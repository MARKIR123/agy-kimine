/** 像素气泡不排版 Markdown，去掉常见标记，只留能读的文字。 */
export function plainText(markdown: string): string {
  return markdown.split(/(^```[^\n]*\n[\s\S]*?^```[ \t]*$)/m).map((part, i) => {
    // 代码块里的内容原样保留，只去掉围栏。
    if (i % 2) return part.replace(/^```[^\n]*\n/, '').replace(/\n?```[ \t]*$/, '');
    return part
      .replace(/!?\[([^\]\n]*)\]\([^)\n]*\)/g, '$1')
      .replace(/^#{1,6}[ \t]+/gm, '')
      .replace(/^([ \t]*)[*-][ \t]+/gm, '$1· ')
      .replace(/\*\*([^*\n]+)\*\*/g, '$1')
      .replace(/`([^`\n]+)`/g, '$1');
  }).join('').trim();
}
