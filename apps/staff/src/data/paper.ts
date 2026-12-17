/**
 * The notebook's paper sounds — design/prototype/Profile.dc.html (`paperSound`): the page opening,
 * closing, and a note being written. The three small files are made by
 * scripts/staff-app-paper-sounds.mjs from the prototype's own recipe. On or off is remembered on
 * this phone only (it is about where the phone is, not who holds it).
 */
import AsyncStorage from "@react-native-async-storage/async-storage";
import { createAudioPlayer, type AudioPlayer } from "expo-audio";
import { useEffect, useState } from "react";

export type PaperSound = "open" | "close" | "save";
const FILES: Record<PaperSound, number> = {
  open: require("../../assets/sounds/paper-open.wav"),
  close: require("../../assets/sounds/paper-close.wav"),
  save: require("../../assets/sounds/paper-save.wav"),
};
const KEY = "paperSound";
const players: Partial<Record<PaperSound, AudioPlayer>> = {};

/** Plays one, unless the sound was switched off on this phone; a phone that cannot simply stays quiet. */
export function playPaper(kind: PaperSound): void {
  AsyncStorage.getItem(KEY)
    .catch(() => null)
    .then((saved) => {
      if (saved === "off") return;
      try {
        const player = players[kind] ?? (players[kind] = createAudioPlayer(FILES[kind]));
        void player.seekTo(0).catch(() => {});
        player.play();
      } catch {
        // no sound on this phone
      }
    });
}

/** [on, flip]: on until the person switches it off. */
export function usePaperSound(): [boolean, () => void] {
  const [on, setOn] = useState(true);
  useEffect(() => {
    let live = true;
    AsyncStorage.getItem(KEY)
      .then((v) => live && v === "off" && setOn(false))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  const flip = () => {
    const next = !on;
    setOn(next);
    AsyncStorage.setItem(KEY, next ? "on" : "off")
      .catch(() => {})
      // Switching it on is answered with the sound itself.
      .then(() => next && playPaper("open"));
  };
  return [on, flip];
}
