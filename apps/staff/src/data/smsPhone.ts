/** The browser build (local checks): no SIM, so the desk app cannot be the clinic's SMS sender. */
export const available = (): boolean => false;
export const hasPermission = (): boolean => false;
export const askPermission = async (): Promise<boolean> => false;
export const sendText = async (_to: string, _body: string): Promise<{ sent: boolean; error: string | null }> => ({ sent: false, error: "no_sms_service" });
export const deviceId = (): string => "";
export const deviceName = (): string => "Clinic phone";
