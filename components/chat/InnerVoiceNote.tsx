import { IconChevron } from "@/components/Icons";

export default function InnerVoiceNote({ text }: { text: string }) {
  return (
    <details className="ec-inner-voice">
      <summary data-onwp>
        心声 <IconChevron size={13} />
      </summary>
      <p className="ec-inner-voice-paper">{text}</p>
    </details>
  );
}
