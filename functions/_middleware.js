// Cloudflare Pages middleware: block Anthropic crawlers and SAIL/Claude agent
// traffic by User-Agent and by the official IPv4 prefix lists.
// IP sources (snapshot 2026-12-26):
//   https://claude.com/crawling/bots.json
//   https://claude.com/.well-known/sail
// Refresh the prefixes when Anthropic publishes new ranges.

const BLOCKED_UA_MARKERS = [
  'claudebot',
  'claude-searchbot',
  'claude-user',
  'claude-web',
  'anthropic-ai',
  'claude-agent',
];

const BLOCKED_IPV4_CIDRS = [
  "34.27.226.157/32",
  "34.28.61.235/32",
  "34.29.102.120/32",
  "34.29.203.212/32",
  "34.31.25.14/32",
  "34.31.137.78/32",
  "34.42.69.222/32",
  "34.44.223.19/32",
  "34.46.30.34/32",
  "34.55.36.247/32",
  "34.57.207.183/32",
  "34.58.66.81/32",
  "34.59.145.199/32",
  "34.59.182.128/32",
  "34.60.73.195/32",
  "34.61.163.125/32",
  "34.61.190.66/32",
  "34.63.68.49/32",
  "34.66.140.38/32",
  "34.66.255.143/32",
  "34.67.187.248/32",
  "34.68.65.207/32",
  "34.68.82.238/32",
  "34.68.107.159/32",
  "34.69.31.131/32",
  "34.70.177.231/32",
  "34.70.237.116/32",
  "34.71.48.211/32",
  "34.71.122.171/32",
  "34.71.184.131/32",
  "34.72.159.41/32",
  "34.72.182.152/32",
  "34.121.187.210/32",
  "34.122.81.133/32",
  "34.123.121.245/32",
  "34.123.136.126/32",
  "34.123.155.247/32",
  "34.132.87.226/32",
  "34.135.170.31/32",
  "34.152.124.140/32",
  "34.153.21.190/32",
  "34.162.27.34/32",
  "34.162.86.102/32",
  "34.162.90.102/32",
  "34.162.111.78/32",
  "34.162.153.71/32",
  "34.162.191.81/32",
  "34.162.230.222/32",
  "34.162.244.71/32",
  "34.171.207.92/32",
  "34.173.160.231/32",
  "34.186.252.4/32",
  "35.192.5.137/32",
  "35.192.250.119/32",
  "35.193.153.136/32",
  "35.202.185.39/32",
  "35.223.1.109/32",
  "35.224.193.113/32",
  "35.225.109.0/32",
  "35.238.4.124/32",
  "35.238.18.75/32",
  "35.238.220.6/32",
  "35.253.47.110/32",
  "104.155.151.33/32",
  "104.197.132.70/32",
  "104.197.251.118/32",
  "136.71.21.147/32",
  "136.79.143.251/32",
  "136.83.20.215/32",
  "136.111.126.195/32",
  "136.112.51.247/32",
  "136.112.162.37/32",
  "136.112.250.199/32",
  "136.113.65.222/32",
  "136.113.104.86/32",
  "136.114.50.187/32",
  "136.114.243.224/32",
  "136.115.198.245/32",
  "153.61.208.16/32",
  "153.61.208.64/26",
  "153.61.208.128/27",
  "153.61.208.192/27",
  "216.73.216.0/22",
];

function ipv4ToInt(ip) {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (n > 255) return null;
    value = ((value << 8) | n) >>> 0;
  }
  return value;
}

function parseCidr(cidr) {
  const [address, prefixText] = cidr.split('/');
  const prefix = prefixText === undefined ? 32 : Number(prefixText);
  const start = ipv4ToInt(address);
  if (start === null || !Number.isInteger(prefix) || prefix < 0 || prefix > 32) return null;
  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  return [(start & mask) >>> 0, ((start & mask) | (~mask >>> 0)) >>> 0];
}

const BLOCKED_RANGES = BLOCKED_IPV4_CIDRS
  .map(parseCidr)
  .filter((range) => range !== null);

function isBlockedIp(ip) {
  const value = ipv4ToInt(ip);
  if (value === null) return false;
  for (const [start, end] of BLOCKED_RANGES) {
    if (value >= start && value <= end) return true;
  }
  return false;
}

function isBlockedUserAgent(userAgent) {
  const ua = (userAgent || '').toLowerCase();
  return BLOCKED_UA_MARKERS.some((marker) => ua.includes(marker));
}

export async function onRequest(context) {
  const { request } = context;
  const ip = request.headers.get('CF-Connecting-IP') || '';
  const userAgent = request.headers.get('User-Agent') || '';

  if (isBlockedUserAgent(userAgent) || isBlockedIp(ip)) {
    return new Response('Forbidden\n', {
      status: 403,
      headers: {
        'content-type': 'text/plain; charset=utf-8',
        'cache-control': 'no-store',
        'x-robots-tag': 'noindex, nofollow',
      },
    });
  }

  return context.next();
}
