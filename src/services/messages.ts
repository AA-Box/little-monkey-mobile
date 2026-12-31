/** Says what the person can do, for the refusals of a node that need a step on
 * the computer. Every other reason is shown as the node gave it. */
const EXPLANATIONS: readonly (readonly [RegExp, string])[] = [
  [
    /No recipe named 'mobile-chat'/i,
    'Chat is not set up on the computer yet. In Little Monkey on the computer, create a task named “mobile-chat” with the model you want and a parameter named “prompt”. Then send this again.',
  ],
  [
    /kill switch is engaged/i,
    'The emergency stop is on. Release it on the computer under Settings, Background and remote, Service, then try again.',
  ],
  [
    /timestamp is outside the accepted window/i,
    'The clock of this phone and the clock of the computer differ by more than five minutes. Set both to automatic time.',
  ],
  [
    /device is revoked|Unknown remote device/i,
    'The computer no longer knows this phone. Disconnect in Settings, then pair again.',
  ],
];

export function explain(error: unknown, fallback = 'Something went wrong.'): string {
  const reason = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  if (!reason) return fallback;
  return EXPLANATIONS.find(([pattern]) => pattern.test(reason))?.[1] ?? reason;
}

const TOOL_WORDS: readonly (readonly [RegExp, string])[] = [
  [/^(read|view|open|cat)(_|$)/, 'Read'],
  [/^(write|create)(_|$)/, 'Write'],
  [/^(edit|patch|apply)(_|$)/, 'Edit'],
  [/^(run|bash|shell|exec|execute|terminal)(_|$)/, 'Run'],
  [/^(search|grep|find|glob)(_|$)/, 'Search'],
  [/^(list|ls)(_|$)/, 'List'],
  [/^(web|fetch|browse|http)(_|$)/, 'Look up'],
];

const QUESTIONS: Readonly<Record<string, string>> = {
  Read: 'Read this?',
  Write: 'Write this file?',
  Edit: 'Change this file?',
  Run: 'Run this command?',
  Search: 'Search for this?',
  List: 'List this folder?',
  'Look up': 'Open this address?',
};

/** What the person decides when a tool asks for permission. */
export function toolQuestion(tool: string): string {
  const label = toolLabel(tool);
  return QUESTIONS[label] ?? `Use “${label}”?`;
}

/** `write_file` becomes “Write”, and a tool without a common word keeps its name. */
export function toolLabel(tool: string): string {
  const word = TOOL_WORDS.find(([pattern]) => pattern.test(tool.toLowerCase()))?.[1];
  if (word) return word;
  const name = tool.replaceAll('_', ' ').trim() || 'Tool';
  return name.charAt(0).toUpperCase() + name.slice(1);
}
