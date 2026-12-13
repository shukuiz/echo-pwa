const plainText = (value) => typeof value === "string" ? value : "";

export function chatDeltas(payload) {
  if (payload.type === "response.reasoning_summary_text.delta") return { thought: plainText(payload.delta) };
  if (payload.type === "response.output_text.delta") return { content: plainText(payload.delta) };
  if (payload.delta?.type === "thinking_delta") return { thought: plainText(payload.delta.thinking) };
  if (payload.delta?.type === "text_delta") return { content: plainText(payload.delta.text) };

  const choice = payload.choices?.[0];
  const event = choice?.delta ?? choice?.message;
  const parts = Array.isArray(event?.content) ? event.content : payload.candidates?.[0]?.content?.parts;
  const isThought = (part) => part?.thought === true || part?.type === "thinking" || part?.type === "reasoning";
  const thoughtParts = Array.isArray(parts)
    ? parts.filter(isThought).map((part) => plainText(part.thinking ?? part.text)).join("")
    : "";
  const details = Array.isArray(event?.reasoning_details)
    ? event.reasoning_details.map((part) => part?.type === "reasoning.summary" ? plainText(part.summary)
      : part?.type === "reasoning.text" ? plainText(part.text) : "").join("")
    : "";
  return {
    thought: details || plainText(event?.reasoning_content) || plainText(event?.reasoning) ||
      plainText(event?.thinking) || plainText(event?.reasoning_summary) || thoughtParts,
    content: plainText(event?.content) || (Array.isArray(parts)
      ? parts.filter((part) => !isThought(part)).map((part) => plainText(part?.text)).join("")
      : ""),
  };
}

