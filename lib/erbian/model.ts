export type ReadingSegment = {
  clean: string;
  spoken: string;
  needsTone?: boolean;
};

export type Progress = {
  index: number;
  time: number;
  at: number;
  finished?: boolean;
};

export type TimerSetting = "off" | "end" | number;

export type Story = {
  id: string;
  title: string;
  source: "import" | "written" | "mixed";
  paragraphs: ReadingSegment[];
  favorite: boolean;
  draft: boolean;
  createdAt: number;
  updatedAt: number;
  progress?: Progress;
  bookended?: boolean;
};
