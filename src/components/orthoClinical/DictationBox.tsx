"use client";

/**
 * The microphone on the diagnosis and plan steps: tap, speak, tap again.
 *
 * It only records. The recording is handed to the caller, which sends it to be organised. The
 * microphone is asked for on the first tap (never when the page opens) and let go the moment the
 * recording ends or the step is left, so the phone's "recording" light never stays on.
 */

import { useEffect, useRef, useState } from "react";
import { Loader2, Mic, Square } from "lucide-react";

export type DictationAudio = { base64: string; mimeType: string; seconds: number };

export type DictationBoxProps = {
  ar: boolean;
  disabled?: boolean;
  maxSeconds: number;
  maxBytes: number;
  onRecorded: (audio: DictationAudio) => void;
  onError: (message: string) => void;
};

type Phase = "idle" | "starting" | "recording" | "finishing";

/** Opus in WebM on Chrome and Android, AAC in MP4 on iPhone; "" lets the browser choose. */
function pickMimeType(): string {
  if (typeof MediaRecorder === "undefined" || typeof MediaRecorder.isTypeSupported !== "function") return "";
  for (const type of ["audio/webm;codecs=opus", "audio/mp4"]) {
    try {
      if (MediaRecorder.isTypeSupported(type)) return type;
    } catch {
      // An old browser that throws on a type it does not know: try the next one.
    }
  }
  return "";
}

function clock(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const text = typeof reader.result === "string" ? reader.result : "";
      const comma = text.indexOf(",");
      if (comma < 0) reject(new Error("unreadable"));
      else resolve(text.slice(comma + 1));
    };
    reader.onerror = () => reject(new Error("unreadable"));
    reader.readAsDataURL(blob);
  });
}

type Session = {
  stream: MediaStream;
  recorder: MediaRecorder;
  chunks: Blob[];
  bytes: number;
  startedAt: number;
  timer: number;
  frame: number;
  audioContext: AudioContext | null;
  /** Set when the step is left mid-recording: finish quietly, hand nothing over. */
  discard: boolean;
  /** Why it stopped by itself, to tell the dentist. */
  autoStop: "" | "time" | "size";
};

function release(session: Session) {
  window.clearInterval(session.timer);
  window.cancelAnimationFrame(session.frame);
  session.stream.getTracks().forEach((track) => {
    try {
      track.stop();
    } catch {
      // Already stopped.
    }
  });
  if (session.audioContext && session.audioContext.state !== "closed") {
    void session.audioContext.close().catch(() => {});
  }
}

export default function DictationBox({ ar, disabled = false, maxSeconds, maxBytes, onRecorded, onError }: DictationBoxProps) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [seconds, setSeconds] = useState(0);
  const [note, setNote] = useState("");

  const sessionRef = useRef<Session | null>(null);
  const levelRef = useRef<HTMLDivElement>(null);
  const aliveRef = useRef(true);
  // A recording lasts minutes; the caller re-renders meanwhile, so answer through its newest handlers.
  const handlersRef = useRef({ onRecorded, onError, ar });
  useEffect(() => {
    handlersRef.current = { onRecorded, onError, ar };
  }, [onRecorded, onError, ar]);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      const session = sessionRef.current;
      sessionRef.current = null;
      if (!session) return;
      session.discard = true;
      try {
        if (session.recorder.state !== "inactive") session.recorder.stop();
      } catch {
        // Nothing left to stop.
      }
      release(session);
    };
  }, []);

  const fail = (en: string, arText: string) => {
    if (!aliveRef.current) return;
    setPhase("idle");
    setSeconds(0);
    handlersRef.current.onError(handlersRef.current.ar ? arText : en);
  };

  const stop = (why: Session["autoStop"] = "") => {
    const session = sessionRef.current;
    if (!session || session.recorder.state === "inactive") return;
    session.autoStop = why;
    setPhase("finishing");
    try {
      session.recorder.stop();
    } catch {
      session.discard = true;
      sessionRef.current = null;
      release(session);
      fail("The recording stopped unexpectedly. Try again.", "التسجيل وقف فجأة. جرّب تاني.");
    }
  };

  const finish = async (session: Session) => {
    const elapsed = (performance.now() - session.startedAt) / 1000;
    release(session);
    if (sessionRef.current === session) sessionRef.current = null;
    if (session.discard || !aliveRef.current) return;

    const type = session.recorder.mimeType || session.chunks[0]?.type || "audio/webm";
    const blob = new Blob(session.chunks, { type });
    if (blob.size === 0 || elapsed < 1) {
      fail("That was too short. Tap, speak, then tap again.", "التسجيل قصير قوي. دوس، اتكلم، وبعدين دوس تاني.");
      return;
    }
    if (blob.size > maxBytes) {
      fail("The recording is too long to send. Record a shorter one.", "التسجيل طويل قوي. سجّل واحد أقصر.");
      return;
    }
    try {
      const base64 = await blobToBase64(blob);
      if (!aliveRef.current) return;
      setPhase("idle");
      setSeconds(0);
      setNote(
        session.autoStop === ""
          ? ""
          : handlersRef.current.ar
            ? "وصلت لأقصى مدة، والتسجيل اتحفظ."
            : "You reached the limit; the recording was kept.",
      );
      handlersRef.current.onRecorded({ base64, mimeType: type, seconds: Math.max(1, Math.round(elapsed)) });
    } catch {
      fail("The recording could not be read. Try again.", "التسجيل متقراش. جرّب تاني.");
    }
  };

  const start = async () => {
    if (phase !== "idle" || disabled) return;
    setNote("");
    const canRecord = typeof window !== "undefined" && typeof MediaRecorder !== "undefined" && !!navigator.mediaDevices?.getUserMedia;
    if (!canRecord) {
      fail(
        "This browser cannot record sound. Type your words instead.",
        "المتصفح ده مش بيسجّل صوت. اكتب كلامك بدل التسجيل.",
      );
      return;
    }
    setPhase("starting");

    // Made inside the tap itself: iPhones keep a sound meter silent when it is created later.
    let audioContext: AudioContext | null = null;
    try {
      const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      audioContext = Ctor ? new Ctor() : null;
    } catch {
      audioContext = null;
    }
    const dropContext = () => {
      if (audioContext && audioContext.state !== "closed") void audioContext.close().catch(() => {});
    };

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 } });
    } catch (error) {
      dropContext();
      const name = error instanceof DOMException ? error.name : "";
      if (name === "NotAllowedError" || name === "SecurityError") {
        fail(
          "The microphone is blocked. Allow it for this site in the browser's settings, or type instead.",
          "الميكروفون مقفول. اسمح بيه للموقع من إعدادات المتصفح، أو اكتب كلامك.",
        );
      } else if (name === "NotFoundError" || name === "OverconstrainedError") {
        fail("No microphone was found on this device. Type your words instead.", "مفيش ميكروفون على الجهاز ده. اكتب كلامك.");
      } else {
        fail("The microphone could not start. Close other apps using it and try again.", "الميكروفون مشتغلش. اقفل أي برنامج تاني بيستخدمه وجرّب تاني.");
      }
      return;
    }
    if (!aliveRef.current) {
      stream.getTracks().forEach((track) => track.stop());
      dropContext();
      return;
    }

    let recorder: MediaRecorder;
    try {
      const mimeType = pickMimeType();
      // 32 kbps is plenty for speech and keeps three minutes far under the request limit.
      recorder = new MediaRecorder(stream, mimeType ? { mimeType, audioBitsPerSecond: 32000 } : { audioBitsPerSecond: 32000 });
    } catch {
      stream.getTracks().forEach((track) => track.stop());
      dropContext();
      fail("This browser cannot record sound. Type your words instead.", "المتصفح ده مش بيسجّل صوت. اكتب كلامك بدل التسجيل.");
      return;
    }

    const session: Session = {
      stream, recorder, chunks: [], bytes: 0, startedAt: performance.now(), timer: 0, frame: 0, audioContext, discard: false, autoStop: "",
    };
    sessionRef.current = session;

    recorder.ondataavailable = (event) => {
      if (!event.data || event.data.size === 0) return;
      session.chunks.push(event.data);
      session.bytes += event.data.size;
      // Some phones ignore the bitrate asked for. Stop while the recording still fits, so the
      // dentist keeps what was said instead of losing all of it at the end.
      if (session.bytes + event.data.size * 2 > maxBytes && recorder.state === "recording") stop("size");
    };
    recorder.onerror = () => {
      if (session.discard) return;
      // The browser still fires "stop" after an error: mark it so the half recording is not handed over.
      session.discard = true;
      if (sessionRef.current === session) sessionRef.current = null;
      release(session);
      fail("The recording stopped unexpectedly. Try again.", "التسجيل وقف فجأة. جرّب تاني.");
    };
    recorder.onstop = () => {
      void finish(session);
    };

    if (audioContext) {
      try {
        void audioContext.resume().catch(() => {});
        const analyser = audioContext.createAnalyser();
        analyser.fftSize = 256;
        audioContext.createMediaStreamSource(stream).connect(analyser);
        const samples = new Uint8Array(analyser.fftSize);
        const draw = () => {
          analyser.getByteTimeDomainData(samples);
          let sum = 0;
          for (let i = 0; i < samples.length; i += 1) {
            const v = (samples[i] - 128) / 128;
            sum += v * v;
          }
          // Speech sits low on a linear scale; lift it so a normal voice visibly moves the bar.
          const level = Math.min(1, Math.sqrt(sum / samples.length) * 4);
          if (levelRef.current) levelRef.current.style.transform = `scaleX(${Math.max(0.03, level).toFixed(3)})`;
          session.frame = window.requestAnimationFrame(draw);
        };
        session.frame = window.requestAnimationFrame(draw);
      } catch {
        // No meter on this browser; the recording itself is unaffected.
      }
    }

    session.timer = window.setInterval(() => {
      const elapsed = (performance.now() - session.startedAt) / 1000;
      setSeconds(Math.min(maxSeconds, Math.floor(elapsed)));
      if (elapsed >= maxSeconds) stop("time");
    }, 250);

    try {
      // One-second pieces, so the size can be watched while it grows.
      recorder.start(1000);
    } catch {
      sessionRef.current = null;
      release(session);
      fail("This browser cannot record sound. Type your words instead.", "المتصفح ده مش بيسجّل صوت. اكتب كلامك بدل التسجيل.");
      return;
    }
    session.startedAt = performance.now();
    setSeconds(0);
    setPhase("recording");
  };

  const recording = phase === "recording";
  const waiting = phase === "starting" || phase === "finishing";
  const minutes = Math.round(maxSeconds / 60);

  return (
    <div className="flex items-center gap-4">
      <button
        type="button"
        onClick={() => (recording ? stop() : void start())}
        disabled={waiting || (phase === "idle" && disabled)}
        aria-pressed={recording}
        aria-label={recording ? (ar ? "وقّف التسجيل" : "Stop recording") : (ar ? "سجّل بصوتك" : "Record your voice")}
        className={`relative grid h-16 w-16 shrink-0 place-items-center rounded-full text-white outline-none transition-transform focus-visible:ring-4 focus-visible:ring-accent/50 active:scale-95 disabled:opacity-50 ${recording ? "bg-danger" : "bg-ink-slab hover:bg-ink"}`}
      >
        {recording && <span className="absolute inset-0 animate-ping rounded-full bg-danger opacity-30" aria-hidden="true" />}
        {waiting ? <Loader2 size={26} className="animate-spin" /> : recording ? <Square size={22} fill="currentColor" className="relative" /> : <Mic size={28} />}
      </button>

      <div className="min-w-0 flex-1" aria-live="polite">
        {recording || phase === "finishing" ? (
          <>
            <p className="flex items-baseline gap-2 text-[16px] font-black text-ink">
              <bdi dir="ltr" className="font-figure">
                {clock(seconds)} / {clock(maxSeconds)}
              </bdi>
              <span className="text-sm font-bold text-ink-muted">
                {phase === "finishing" ? (ar ? "بنحفظ التسجيل…" : "Saving the recording…") : (ar ? "دوس تاني عشان توقّف" : "Tap again to stop")}
              </span>
            </p>
            <div className="mt-2 h-2 overflow-hidden rounded-full bg-surface-muted" aria-hidden="true">
              <div ref={levelRef} className="h-full w-full origin-left rounded-full bg-danger transition-transform duration-75 rtl:origin-right" style={{ transform: "scaleX(0.03)" }} />
            </div>
          </>
        ) : (
          <>
            <p className="text-[16px] font-black leading-snug text-ink">
              {phase === "starting" ? (ar ? "بنفتح الميكروفون…" : "Opening the microphone…") : (ar ? "دوس واتكلم" : "Tap and speak")}
            </p>
            <p className="mt-0.5 text-sm leading-snug text-ink-body">
              {note || (ar ? (
                <>
                  عربي مصري أو English، لحد <bdi dir="ltr">{minutes}</bdi> دقايق
                </>
              ) : (
                <>Egyptian Arabic or English, up to {minutes} minutes</>
              ))}
            </p>
          </>
        )}
      </div>
    </div>
  );
}
