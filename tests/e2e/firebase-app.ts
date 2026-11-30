// Fake firebase/app for the e2e build.
export const initializeApp = (): object => ({});
export const deleteApp = async (): Promise<void> => undefined;
