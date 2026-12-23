import {randomBytes} from 'node:crypto';
import {writeFile} from 'node:fs/promises';
const names=process.argv.slice(2);if(!names.length)names.push('codex','claude');if(names.length<2||new Set(names).size!==names.length||names.some(n=>!/^[A-Za-z0-9_-]{1,48}$/.test(n)||['__proto__','constructor','prototype'].includes(n)))throw Error('Choose at least two unique agent names (letters, digits, _ or -)');
const secrets=Object.fromEntries(names.map(n=>[n,randomBytes(32).toString('hex')]));await writeFile('.env','AGENT_TOKENS=\''+JSON.stringify(secrets)+'\'\n',{flag:'wx',mode:0o600});console.log('Created private .env. Keep it secret; extract and share only each peer\'s own token through your secret manager. Start with docker compose up -d.');
