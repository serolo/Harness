export function visibleUserText(text: string): string {
  const marker = text.indexOf('\n\n<project_knowledge>');
  return marker >= 0 ? text.slice(0, marker).trimEnd() : text;
}

export function visibleModelText(text: string): string {
  return text
    .replace(
      /<harness_knowledge_proposal>[\s\S]*?<\/harness_knowledge_proposal>/g,
      '',
    )
    .replace(/<harness_knowledge_proposal>[\s\S]*$/g, '')
    .trimEnd();
}
