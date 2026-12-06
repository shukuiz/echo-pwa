"use client";

import { createContext, useContext, useLayoutEffect, useState, type Dispatch, type ReactNode, type SetStateAction } from "react";

const MusicContent = createContext<ReactNode>(null);
const MusicRegistration = createContext<Dispatch<SetStateAction<ReactNode>> | null>(null);

export function BallMusicProvider({ children }: { children: ReactNode }) {
  const [music, setMusic] = useState<ReactNode>(null);
  return <MusicRegistration.Provider value={setMusic}>
    <MusicContent.Provider value={music}>{children}</MusicContent.Provider>
  </MusicRegistration.Provider>;
}

export function useBallMusic() {
  return useContext(MusicContent);
}

export function useRegisterBallMusic(content: ReactNode) {
  const setMusic = useContext(MusicRegistration);
  useLayoutEffect(() => { setMusic?.(content); }, [content, setMusic]);
  useLayoutEffect(() => () => setMusic?.(null), [setMusic]);
}
