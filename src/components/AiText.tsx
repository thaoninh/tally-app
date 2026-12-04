import { type Inline, parseAiText } from '@/lib/ai-text';

function Runs({ content }: { content: Inline[] }) {
  return content.map((run, i) =>
    run.bold ? (
      <strong key={i} className="font-semibold">
        {run.text}
      </strong>
    ) : run.italic ? (
      <em key={i}>{run.text}</em>
    ) : (
      run.text
    ),
  );
}

/** Shows an AI answer written in Markdown as headings, lists and bold text. */
/** `plain` drops the shaded box, for text that sits in a chat bubble (Tally agent). */
export function AiText({ text, className = '', testId, plain = false }: { text: string; className?: string; testId?: string; plain?: boolean }) {
  return (
    <div className={`space-y-2 leading-relaxed ${plain ? '' : 'rounded-xl bg-surface-2 p-4 text-sm'} ${className}`} data-testid={testId}>
      {parseAiText(text).map((block, i) => {
        if (block.kind === 'heading') {
          return (
            <h3 key={i} className="pt-1 font-semibold first:pt-0">
              <Runs content={block.content} />
            </h3>
          );
        }
        if (block.kind === 'list') {
          const List = block.ordered ? 'ol' : 'ul';
          return (
            <List key={i} className={`space-y-1 pl-5 ${block.ordered ? 'list-decimal' : 'list-disc'}`}>
              {block.items.map((item, j) => (
                <li key={j}>
                  <Runs content={item} />
                </li>
              ))}
            </List>
          );
        }
        return (
          <p key={i}>
            <Runs content={block.content} />
          </p>
        );
      })}
    </div>
  );
}
