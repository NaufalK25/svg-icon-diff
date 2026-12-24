'use client';

import { useCallback, useEffect, useRef } from 'react';

import { useAppContext } from '@/context/AppContext';
import { GitHubAuthError } from '@/utils/githubPr';

/** Runs GitHub requests with the current token. One GitHub turns down is renewed once and the request sent again. */
export function useWithToken() {
  const { token, renewToken } = useAppContext();

  // Read the token through a ref: a token saved mid-review applies to the next
  // request without reloading the whole PR
  const tokenRef = useRef(token);
  useEffect(() => {
    tokenRef.current = token;
  }, [token]);

  return useCallback(
    <T>(run: (token: string | undefined) => Promise<T>): Promise<T> =>
      run(tokenRef.current || undefined).catch(async err => {
        if (!(err instanceof GitHubAuthError)) throw err;
        return run((await renewToken()) || undefined);
      }),
    [renewToken],
  );
}
