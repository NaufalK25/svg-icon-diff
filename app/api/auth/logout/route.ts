import { NextResponse } from 'next/server';

import { oauthConfig, setRefreshCookie } from '@/app/api/auth/oauth';

/**
 * Revoke a token from GitHub sign-in, so signing out also ends its access on
 * GitHub's side (it shows up under Settings → Applications until then).
 * Needs the client secret, hence a server route. Best effort: the browser
 * forgets the token either way.
 */
export async function POST(request: Request) {
  const reply = (revoked: boolean, status: number) => {
    const response = NextResponse.json({ revoked }, { status });
    setRefreshCookie(response, undefined, undefined);
    return response;
  };

  const config = oauthConfig();
  if (!config) return reply(false, 501);

  const body: { token?: unknown } = await request.json().catch(() => ({}));
  if (typeof body.token !== 'string' || !body.token) return reply(false, 400);

  const basic = Buffer.from(`${config.clientId}:${config.clientSecret}`).toString('base64');
  const res = await fetch(`https://api.github.com/applications/${config.clientId}/token`, {
    method: 'DELETE',
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Basic ${basic}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ access_token: body.token }),
  });
  // 404: already revoked, or not a token of this app (e.g. a pasted personal token)
  return reply(res.status === 204, res.status === 204 ? 200 : res.status);
}
