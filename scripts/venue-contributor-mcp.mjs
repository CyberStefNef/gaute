// Dependency-free MCP stdio adapter (2025-11-25). All domain validation and
// authorisation lives in the API. GitHub-authorized submissions publish there.
import { contributorClient, contributorTools } from './venue-contributor-client.mjs';
let phase = 'new',
  buffer = '',
  queue = Promise.resolve();
const client = contributorClient();
const send = (value) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...value }) + '\n');
async function handle(message) {
  const { id, method, params = {} } = message ?? {};
  if (
    message?.jsonrpc !== '2.0' ||
    typeof method !== 'string' ||
    (id !== undefined && typeof id !== 'number' && typeof id !== 'string')
  ) {
    send({ id: id ?? null, error: { code: -32600, message: 'Invalid request' } });
    return;
  }
  if (id === undefined) {
    if (method === 'notifications/initialized' && phase === 'initializing') phase = 'ready';
    return;
  }
  try {
    let result;
    if (method === 'ping') result = {};
    else if (method === 'initialize' && phase === 'new') {
      phase = 'initializing';
      result = {
        protocolVersion: ['2025-11-25', '2025-06-18', '2024-11-05'].includes(params.protocolVersion)
          ? params.protocolVersion
          : '2025-11-25',
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'gaute-venues', version: '1.0.0' },
        instructions:
          "Research evidence and check duplicates. GitHub repository writers can submit validated venue changes for automatic publication. Submission changes live data; act only on the user's authorized venue task and inspect its returned status.",
      };
    } else if (phase !== 'ready')
      throw Object.assign(Error('Initialize the session first'), { code: -32600 });
    else if (method === 'tools/list') result = { tools: contributorTools };
    else if (method === 'tools/call') {
      const tool = contributorTools.find((tool) => tool.name === params.name);
      if (!tool) throw Object.assign(Error('Unknown tool'), { code: -32602 });
      const args = params.arguments ?? {};
      if (
        !args ||
        typeof args !== 'object' ||
        Array.isArray(args) ||
        Object.keys(args).some((key) => !(key in tool.inputSchema.properties)) ||
        tool.inputSchema.required.some((key) => args[key] === undefined)
      )
        throw Object.assign(Error('Invalid tool arguments'), { code: -32602 });
      try {
        const value = await client.call(params.name, args);
        result = { content: [{ type: 'text', text: JSON.stringify(value) }] };
      } catch (error) {
        result = { isError: true, content: [{ type: 'text', text: error.message }] };
      }
    } else throw Object.assign(Error('Method not found'), { code: -32601 });
    send({ id, result });
  } catch (error) {
    send({ id, error: { code: error.code ?? -32603, message: error.message } });
  }
}
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buffer += chunk;
  if (Buffer.byteLength(buffer) > 512 * 1024) {
    send({ id: null, error: { code: -32600, message: 'MCP input buffer exceeds 512 KB' } });
    process.exit(1);
  }
  let at;
  while ((at = buffer.indexOf('\n')) >= 0) {
    const line = buffer.slice(0, at);
    buffer = buffer.slice(at + 1);
    if (!line.trim()) continue;
    queue = queue.then(async () => {
      let message;
      try {
        message = JSON.parse(line);
      } catch {
        send({ id: null, error: { code: -32700, message: 'Invalid JSON' } });
        return;
      }
      await handle(message);
    });
  }
});
