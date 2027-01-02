import { readFileSync, writeFileSync } from 'node:fs';
import { contributorClient } from './venue-contributor-client.mjs';
const [command, ...args] = process.argv.slice(2);
const option = (name) => {
  const i = args.indexOf('--' + name);
  return i < 0 ? undefined : args[i + 1];
};
const input = () => JSON.parse(readFileSync(option('file') ?? 0, 'utf8'));
async function main() {
  if (command === 'help' || !command) {
    console.log(
      'Gaute venues: me | cities | search [--query TEXT --city ID] | get ID | validate [--file JSON] | submit --key STABLE_KEY [--file JSON] | list [--status STATUS] | status ID | review ID --decision approve|reject --note TEXT | publish ID | proposals | resolve-proposal ID verified|rejected | credentials | issue --name NAME --role contributor|reviewer --out PRIVATE_FILE | revoke ID | audit',
    );
    return;
  }
  const client = contributorClient();
  let result;
  switch (command) {
    case 'me':
      result = await client.request('/me');
      break;
    case 'cities':
      result = await client.call('cities');
      break;
    case 'search':
      result = await client.call('search_venues', { query: option('query'), city: option('city') });
      break;
    case 'get':
      result = await client.call('get_venue', { id: args[0] });
      break;
    case 'validate':
      result = await client.call('validate_submission', { submission: input() });
      break;
    case 'submit':
      result = await client.call('submit_venue', {
        submission: input(),
        requestKey: option('key'),
      });
      break;
    case 'list':
      result = await client.call('list_submissions', { status: option('status') });
      break;
    case 'status':
      result = await client.call('submission_status', { id: args[0] });
      break;
    case 'review':
      result = await client.request(
        '/submissions/' + encodeURIComponent(args[0]) + '/review',
        'POST',
        { decision: option('decision'), note: option('note') },
      );
      break;
    case 'publish':
      result = await client.request(
        '/submissions/' + encodeURIComponent(args[0]) + '/publish',
        'POST',
        {},
      );
      break;
    case 'proposals':
      result = await client.request('/price-proposals');
      break;
    case 'resolve-proposal':
      result = await client.request(
        '/price-proposals/' + encodeURIComponent(args[0]) + '/resolve',
        'POST',
        { status: args[1] },
      );
      break;
    case 'credentials':
      result = await client.request('/credentials');
      break;
    case 'audit':
      result = await client.request('/audit');
      break;
    case 'revoke':
      result = await client.request(
        '/credentials/' + encodeURIComponent(args[0]) + '/revoke',
        'POST',
        {},
      );
      break;
    case 'issue': {
      const output = option('out');
      if (!output)
        throw Error('Issue requires --out outside the checkout for the private credential.');
      // Reserve the destination before creating a credential, so an existing file
      // cannot cause a lost credential or accidentally disclose it to stdout.
      writeFileSync(output, '', { mode: 0o600, flag: 'wx' });
      const value = await client.request('/credentials', 'POST', {
        name: option('name'),
        role: option('role') ?? 'contributor',
      });
      writeFileSync(output, value.token + '\n', { mode: 0o600 });
      const { token: _token, ...summary } = value;
      result = { ...summary, tokenFile: output };
      break;
    }
    default:
      throw Error('Unknown command. Run npm run venues -- help.');
  }
  console.log(JSON.stringify(result, null, 2));
}
void main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
