import { record } from './log.mjs';

try {
  let input = '';
  process.stdin.setEncoding('utf8');
  for await (const chunk of process.stdin) input += chunk;
  record(JSON.parse(input));
} catch {
  // Diagnostics must not interrupt a tool call, even if storage is unavailable.
}
process.stdout.write('{"decision":"allow"}\n');
