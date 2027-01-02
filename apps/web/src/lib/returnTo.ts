'use client';
/** The ?next= path to return to after signing in; only same-site paths are honoured. */
export function returnTo(): string {
  const next = new URLSearchParams(window.location.search).get('next') ?? '';
  return /^\/(?![/\\])[A-Za-z0-9/_\-?=&%.]*$/.test(next) ? next : '';
}
