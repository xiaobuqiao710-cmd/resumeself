import { publicUrl } from '../deepseek/research';

// Campus sites often route to job details through the fragment.
export function recruitingLink(raw: string) {
  if (!publicUrl(raw.trim())) return '';
  const url = new URL(raw.trim());
  const fragment = url.hash.slice(1);
  const params = new URLSearchParams(fragment.slice(fragment.indexOf('?') + 1));
  for (const list of [url.searchParams, params]) {
    for (const key of list.keys()) {
      if (/^(?:(?:access|refresh|id)[_-]?)?token$|^(session(?:id)?|password|auth|ticket|signature|sig|api[_-]?key|authorization|jwt)$/i.test(key)) return '';
    }
    if (list.has('code') && list.has('state')) return '';
  }
  return url.href;
}
