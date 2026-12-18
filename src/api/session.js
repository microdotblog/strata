import Auth from '../stores/Auth';

export const MICRO_BLOG = 'https://micro.blog';

export function isInvalidToken(status, data) {
  if (status === 401) return true;
  if (status >= 500) return false;
  return [
    'invalid_token',
    'Invalid token',
    'App token was not valid.',
  ].includes(data?.error);
}

// Verification can rotate an app token. Share the request and wait for any
// replacement before acting on a concurrent rejection of the previous token.
const verifications = new Map();

export function verifySession(token, verify) {
  if (!verifications.has(token)) {
    const result = verify().finally(() => verifications.delete(token));
    verifications.set(token, result);
  }
  return verifications.get(token);
}

export class SessionError extends Error {}

export async function authenticatedRequest(
  url,
  {
    token = Auth.selected_user?.token(),
    method = 'GET',
    body,
    form = false,
    expectJson = true,
  } = {},
) {
  if (!token) {
    throw new SessionError();
  }
  const headers = {Authorization: `Bearer ${token}`};
  if (!form) {
    headers['Content-Type'] = 'application/json';
  }
  const response = await fetch(url, {method, headers, body});
  const data =
    response.status === 401 ? null : await response.json().catch(() => null);

  if (
    url.startsWith(`${MICRO_BLOG}/`) &&
    isInvalidToken(response.status, data)
  ) {
    await verifications.get(token);
    await Auth.expire_session(token);
    throw new SessionError();
  }
  if (response.ok === false || data?.error) {
    throw new Error(data?.error_description || 'Please try again later.');
  }
  if (data == null && expectJson) {
    throw new Error('Missing response data');
  }
  return data ?? true;
}
