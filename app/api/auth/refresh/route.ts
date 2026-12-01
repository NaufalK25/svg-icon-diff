import { type NextRequest, NextResponse } from 'next/server';

import {
  ACCESS_TOKEN_URL,
  oauthConfig,
  REFRESH_COOKIE,
  setRefreshCookie,
  type TokenResponse,
} from '@/app/api/auth/oauth';

/** Swap the refresh token from sign-in for a new access token, so an expired one never needs a new sign-in */
export async function POST(request: NextRequest) {
  const config = oauthConfig();
  const refreshToken = request.cookies.get(REFRESH_COOKIE)?.value;
  if (!config || !refreshToken) return NextResponse.json({ error: 'no_refresh_token' }, { status: 401 });

  try {
    const res = await fetch(ACCESS_TOKEN_URL, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_id: config.clientId,
        client_secret: config.clientSecret,
        grant_type: 'refresh_token',
        refresh_token: refreshToken,
      }),
    });
    const data: TokenResponse = await res.json();
    // The cookie stays: another tab may have just swapped it for a newer one
    if (!data.access_token) return NextResponse.json({ error: data.error || `GitHub ${res.status}` }, { status: 401 });
    const response = NextResponse.json({ token: data.access_token, expiresIn: data.expires_in ?? null });
    // GitHub rotates the refresh token on every use
    if (data.refresh_token) setRefreshCookie(response, data.refresh_token, data.refresh_token_expires_in);
    return response;
  } catch (err) {
    return NextResponse.json(
      { error: `Could not reach GitHub: ${err instanceof Error ? err.message : String(err)}` },
      { status: 502 },
    );
  }
}
