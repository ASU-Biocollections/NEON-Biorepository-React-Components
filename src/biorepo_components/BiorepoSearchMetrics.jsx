import React, { useEffect, useState } from 'react';

import DataProductAvailability from '../lib_components/components/DataProductAvailability/DataProductAvailability';

export default function BiorepoSearchMetrics() {
  const [siteCodes, setSiteCodes] = useState(window.biorepoAvailabilitySiteCodes);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (siteCodes || failed) return undefined;

    const panel = document.getElementById('metricsdiv');
    const { searchvar } = document.getElementById('biorepo-search-metrics').dataset;
    const controller = new AbortController();

    // jQuery UI sets aria-hidden on both initial selection and later tab changes.
    const loadOnOpen = async () => {
      if (panel.getAttribute('aria-hidden') !== 'false') return;
      observer.disconnect();
      try {
        const response = await fetch(window.location.href, {
          method: 'POST',
          headers: { 'X-Biorepo-Metrics': '1' },
          body: searchvar ? new URLSearchParams({ searchvar }) : undefined,
          signal: controller.signal,
        });
        if (!response.ok) throw new Error('Metrics request failed');
        const sites = await response.json();
        if (!Array.isArray(sites)) throw new Error('Invalid metrics response');
        window.biorepoAvailabilitySiteCodes = sites;
        setSiteCodes(sites);
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      }
    };

    const observer = new MutationObserver(loadOnOpen);
    observer.observe(panel, { attributes: true, attributeFilter: ['aria-hidden'] });
    loadOnOpen();
    return () => {
      observer.disconnect();
      controller.abort();
    };
  }, [siteCodes, failed]);

  if (failed) {
    return (
      <div role="alert">
        Could not load metrics. <button type="button" onClick={() => setFailed(false)}>Try again</button>
      </div>
    );
  }
  if (!siteCodes) return <p role="status">Loading metrics…</p>;
  if (!siteCodes.length) return <p>No site availability data for this search.</p>;

  return (
    <div className="biorepo-search-metrics-wrapper">
      <style>
        {`
          .ui-widget .biorepo-search-metrics-wrapper button {
            font-size: unset !important;
          }
        `}
      </style>

      <div style={{ padding: '24px' }}>
        <DataProductAvailability
          siteCodes={siteCodes}
          view="ungrouped"
          sortMethod="sites"
          sortDirection="ASC"
        />
      </div>
    </div>
  );
}
