import React from 'react';

const neonApiFields = ['taxonTypeCode', 'scientificname', 'offset', 'limit', 'verbose'];

export function NeonApiLink({ apiUrl, url, children }: {
  apiUrl?: string; url: string; children?: React.ReactNode;
}) {
  const upstream = new URL(url);
  const useDirectLink = upstream.origin === 'https://data.neonscience.org' && Boolean(upstream.searchParams.get('apiToken'));
  let displayUrl = url;
  if (upstream.searchParams.has('apiToken')) {
    upstream.searchParams.delete('apiToken');
    displayUrl = upstream.href;
  }
  let href = useDirectLink ? url : displayUrl;
  if (apiUrl && !useDirectLink) {
    const proxy = new URL(apiUrl, window.location.href);
    proxy.search = '';
    proxy.searchParams.set('action', 'neon-taxonomy');
    for (const field of neonApiFields) {
      const value = upstream.searchParams.get(field);
      if (value !== null) proxy.searchParams.set(field, value);
    }
    href = proxy.pathname + proxy.search;
  }
  return <a href={href} target="_blank" rel="noreferrer">{children ?? displayUrl}</a>;
}

export function TaxonIdLink({ tid, onOpenTaxon }: { tid: number; onOpenTaxon?: (tid: number) => void }) {
  const href = new URL(window.location.href);
  href.searchParams.set('tid', String(tid));
  return (
    <a
      href={href.href}
      onClick={(event) => {
        if (!onOpenTaxon || event.defaultPrevented || event.button !== 0
          || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
        event.preventDefault();
        onOpenTaxon(tid);
      }}
    >
      {tid}
    </a>
  );
}
