import { useEffect, useState } from 'react';

import {
  filterBatchRows,
  groupRefreshBatches,
  parseShopRefreshDetail,
  rowReasonSummary,
  rowSeverity,
  type BatchFilter,
  type RefreshBatch,
  type RefreshRunRow,
  type ShopRefreshDetail,
} from './refreshesModel';
import { refreshAlert, type RefreshSchedule } from './refreshSchedule';
import { supabase } from './supabase';
import { formatDuration, formatPacific } from './time';

const WINDOWS = [7, 14, 30] as const;

export function Refreshes() {
  const [days, setDays] = useState<(typeof WINDOWS)[number]>(14);
  const [runs, setRuns] = useState<RefreshRunRow[] | null>(null);
  const [schedule, setSchedule] = useState<RefreshSchedule | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selectedBatchId, setSelectedBatchId] = useState<string | null>(null);
  const [filter, setFilter] = useState<BatchFilter>('all');
  const [query, setQuery] = useState('');
  const [selectedDealerId, setSelectedDealerId] = useState<string | null>(null);
  const [shopDetail, setShopDetail] = useState<{ dealerId: string; detail: ShopRefreshDetail } | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let live = true;
    void Promise.all([
      supabase.rpc('operator_refresh_runs', { p_days: days }),
      supabase.rpc('operator_refresh_schedule'),
    ]).then(([runsRes, schedRes]) => {
      if (!live) return;
      if (runsRes.error) {
        setError(runsRes.error.message);
        setRuns([]);
        return;
      }
      setError(null);
      const nextRuns = runsRes.data ?? [];
      setRuns(nextRuns);
      setSchedule(schedRes.data?.[0] ?? null);
      const batches = groupRefreshBatches(nextRuns);
      setSelectedBatchId((current) =>
        current && batches.some((batch) => batch.id === current) ? current : (batches[0]?.id ?? null),
      );
    });
    return () => {
      live = false;
    };
  }, [days, reload]);

  useEffect(() => {
    if (!selectedDealerId) return;
    const dealerId = selectedDealerId;
    let live = true;
    void supabase
      .rpc('operator_shop_refresh_detail', { p_dealer_id: dealerId, p_limit: 30 })
      .then(({ data, error: failed }) => {
        if (!live) return;
        setDetailError(failed?.message ?? null);
        if (data) setShopDetail({ dealerId, detail: parseShopRefreshDetail(data) });
      });
    return () => {
      live = false;
    };
  }, [selectedDealerId, reload]);

  const batches = runs ? groupRefreshBatches(runs) : [];
  const activeBatch = batches.find((batch) => batch.id === selectedBatchId) ?? batches[0] ?? null;
  const visibleRows = activeBatch ? filterBatchRows(activeBatch.rows, filter, query) : [];
  const detail = selectedDealerId && shopDetail?.dealerId === selectedDealerId ? shopDetail.detail : null;
  const alert = schedule ? refreshAlert(schedule) : null;

  return (
    <section>
      <header className="toolbar">
        <h1>Refreshes</h1>
        <span className="muted small">Times in Pacific</span>
        <div className="toolbar-end push">
          {WINDOWS.map((windowDays) => (
            <button
              key={windowDays}
              type="button"
              className={days === windowDays ? 'tab on' : 'tab'}
              onClick={() => setDays(windowDays)}>
              {windowDays}d
            </button>
          ))}
          <button
            type="button"
            className="ghost compact"
            onClick={() => setReload((current) => current + 1)}>
            Reload
          </button>
        </div>
      </header>

      {alert ? (
        <div className={`refresh-banner ${alert.level}`} role="status">
          <strong>{alert.title}</strong>
          <span className="muted small">{alert.detail}</span>
        </div>
      ) : null}

      {error ? <p className="error">{error}</p> : null}

      {runs === null ? (
        <p className="muted">Loading refresh history…</p>
      ) : batches.length === 0 ? (
        <p className="muted">No refresh runs recorded in the last {days} days.</p>
      ) : (
        <div className="inbox-split accounts-split">
          <aside className="inbox-rail accounts-rail" aria-label="Refresh runs">
            <div className="inbox-rail-head">
              <h2>Runs</h2>
              <span className="muted small">
                {batches.length} {batches.length === 1 ? 'run' : 'runs'} in {days}d
              </span>
            </div>
            <ul className="inbox-conv-list">
              {batches.map((batch) => (
                <li key={batch.id}>
                  <BatchCard
                    batch={batch}
                    active={activeBatch?.id === batch.id}
                    onSelect={() => setSelectedBatchId(batch.id)}
                  />
                </li>
              ))}
            </ul>
          </aside>

          <div className="inbox-pane">
            {activeBatch ? (
              <div className="accounts-pane-body">
                <BatchOverview batch={activeBatch} />

                <div className="toolbar">
                  <input
                    type="search"
                    placeholder="Filter shops or errors…"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                  />
                  <FilterChip
                    label={`All (${activeBatch.rows.length})`}
                    active={filter === 'all'}
                    onClick={() => setFilter('all')}
                  />
                  <FilterChip
                    label={`Failed (${activeBatch.totals.failed})`}
                    active={filter === 'failed'}
                    onClick={() => setFilter('failed')}
                  />
                  <FilterChip
                    label={`0 found (${activeBatch.totals.empty})`}
                    active={filter === 'empty'}
                    onClick={() => setFilter('empty')}
                  />
                  <FilterChip
                    label={`Incomplete (${activeBatch.totals.incomplete})`}
                    active={filter === 'incomplete'}
                    onClick={() => setFilter('incomplete')}
                  />
                  <FilterChip
                    label="Changed"
                    active={filter === 'changed'}
                    onClick={() => setFilter('changed')}
                  />
                </div>

                {visibleRows.length === 0 ? (
                  <p className="muted">No shops match this filter.</p>
                ) : (
                  <div className="table-card scroller">
                    <table>
                      <thead>
                        <tr>
                          <th>Shop</th>
                          <th>Status</th>
                          <th className="num">Found</th>
                          <th className="num">Added</th>
                          <th className="num">Changed</th>
                          <th className="num">Published</th>
                          <th className="num">Retired</th>
                          <th className="num">Pending</th>
                          <th>Detail / Why</th>
                        </tr>
                      </thead>
                      <tbody>
                        {visibleRows.map((row) => {
                          const severity = rowSeverity(row);
                          const selected = selectedDealerId === row.dealer_id;
                          return (
                            <tr
                              key={row.id}
                              className={selected ? 'row-selected clickable' : 'clickable'}
                              onClick={() => setSelectedDealerId(row.dealer_id)}>
                              <td>
                                <strong>{row.dealer_name}</strong>
                                {row.dealer_website ? (
                                  <div className="muted small">{row.dealer_website}</div>
                                ) : null}
                              </td>
                              <td>
                                <span
                                  className={`badge ${
                                    severity === 'ok'
                                      ? 'ok'
                                      : severity === 'error'
                                        ? 'bad'
                                        : severity === 'warn'
                                          ? 'wait'
                                          : ''
                                  }`}>
                                  {row.skipped
                                    ? 'skipped'
                                    : !row.ok || row.fatal
                                      ? 'failed'
                                      : row.complete === false
                                        ? 'incomplete'
                                        : row.found === 0
                                          ? 'empty'
                                          : 'ok'}
                                </span>
                              </td>
                              <td className="num">{row.found}</td>
                              <td className="num">{row.added}</td>
                              <td className="num">{row.changed}</td>
                              <td className="num">{row.published}</td>
                              <td className="num">{row.retired}</td>
                              <td className="num">{row.pending}</td>
                              <td className="small">{rowReasonSummary(row)}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            ) : null}
          </div>
        </div>
      )}

      {selectedDealerId ? (
        <div className="block">
          <ShopRefreshInspector
            detail={detail}
            error={detailError}
            onClose={() => setSelectedDealerId(null)}
          />
        </div>
      ) : null}
    </section>
  );
}

function BatchCard({
  batch,
  active,
  onSelect,
}: {
  batch: RefreshBatch;
  active: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      className={active ? 'session-item on' : 'session-item'}
      onClick={onSelect}>
      <div className="session-item-top">
        <strong>{formatPacific(batch.endedAt, 'dateTime')}</strong>
        <span
          className={`badge ${
            batch.status === 'ok' ? 'ok' : batch.status === 'failed' ? 'bad' : 'wait'
          }`}>
          {batch.status === 'ok'
            ? 'ok'
            : batch.status === 'failed'
              ? 'failed'
              : `${batch.totals.failed} failed`}
        </span>
      </div>
      <div className="muted small">
        {batch.totals.ok}/{batch.totals.shops} ok
        {batch.totals.skipped > 0 ? ` · ${batch.totals.skipped} skipped` : ''}
        {batch.durationMs > 0 ? ` · ${formatDuration(batch.durationMs)}` : ''}
      </div>
      <div className="muted small">
        +{batch.totals.published} published · {batch.totals.retired} retired · {batch.totals.found} found
      </div>
    </button>
  );
}

function BatchOverview({ batch }: { batch: RefreshBatch }) {
  return (
    <div className="block-tight">
      <div className="inbox-pane-head">
        <div>
          <h2 className="inbox-pane-title">{formatPacific(batch.endedAt, 'dateTime')}</h2>
          <p className="inbox-pane-sub muted small">
            Started {formatPacific(batch.startedAt, 'time')} · Finished {formatPacific(batch.endedAt, 'time')}
            {batch.durationMs > 0 ? ` · ${formatDuration(batch.durationMs)}` : ''}
          </p>
        </div>
      </div>

      <div className="stats">
        <div className="stat">
          <span className="muted small">Shops OK</span>
          <strong>
            {batch.totals.ok} / {batch.totals.shops}
          </strong>
        </div>
        <div className="stat">
          <span className="muted small">Failed</span>
          <strong>{batch.totals.failed}</strong>
        </div>
        <div className="stat">
          <span className="muted small">Published</span>
          <strong>{batch.totals.published}</strong>
        </div>
        <div className="stat">
          <span className="muted small">Added / Changed</span>
          <strong>
            {batch.totals.added} / {batch.totals.changed}
          </strong>
        </div>
        <div className="stat">
          <span className="muted small">Retired</span>
          <strong>{batch.totals.retired}</strong>
        </div>
        <div className="stat">
          <span className="muted small">0 found / Incomplete</span>
          <strong>
            {batch.totals.empty} / {batch.totals.incomplete}
          </strong>
        </div>
      </div>
    </div>
  );
}

function ShopRefreshInspector({
  detail,
  error,
  onClose,
}: {
  detail: ShopRefreshDetail | null;
  error: string | null;
  onClose: () => void;
}) {
  if (error) return <p className="error">{error}</p>;
  if (!detail) return <p className="muted">Loading shop diagnostics…</p>;

  return (
    <div className="panel">
      <div className="inbox-pane-head">
        <div>
          <h2>
            {detail.dealer.name}
            <span className={`badge ${detail.dealer.permission === 'approved' ? 'ok' : 'wait'}`}>
              {detail.dealer.permission}
            </span>
          </h2>
          <p className="muted small">
            {detail.dealer.website ?? 'No website'}
            {' · '}
            Last sync: {formatPacific(detail.dealer.lastSyncedAt, 'dateTime')}
            {detail.dealer.baselinedAt
              ? ` · Baselined ${formatPacific(detail.dealer.baselinedAt, 'date')}`
              : ' · Not yet baselined'}
          </p>
          {detail.dealer.lastSyncError ? (
            <p className="error small">{detail.dealer.lastSyncError}</p>
          ) : null}
        </div>
        <button type="button" className="ghost compact" onClick={onClose}>
          Close
        </button>
      </div>

      <div className="stats">
        <div className="stat">
          <span className="muted small">Live in deck</span>
          <strong>{detail.inventory.publishedLive}</strong>
        </div>
        <div className="stat">
          <span className="muted small">Missing photos</span>
          <strong>{detail.inventory.missingPhotos}</strong>
        </div>
        <div className="stat">
          <span className="muted small">Source live</span>
          <strong>{detail.inventory.sourceLive}</strong>
        </div>
        <div className="stat">
          <span className="muted small">Queued to publish</span>
          <strong>{detail.inventory.sourceQueued}</strong>
        </div>
        <div className="stat">
          <span className="muted small">Source errors</span>
          <strong>{detail.inventory.sourceFailed}</strong>
        </div>
      </div>

      {detail.inventory.holds.length > 0 ? (
        <div>
          <h3>Held source items</h3>
          <div className="hold-chips">
            {detail.inventory.holds.map((hold) => (
              <span key={hold.reason} className="badge">
                {hold.reason}: {hold.live} live ({hold.total} total)
              </span>
            ))}
          </div>
        </div>
      ) : null}

      {detail.itemErrors.length > 0 ? (
        <div>
          <h3>Recent item publish errors</h3>
          <div className="table-card scroller">
            <table>
              <thead>
                <tr>
                  <th>Watch</th>
                  <th>Error</th>
                  <th>Status</th>
                  <th>Last seen</th>
                </tr>
              </thead>
              <tbody>
                {detail.itemErrors.map((item) => (
                  <tr key={item.id}>
                    <td className="small">
                      <a href={item.sourceUrl} target="_blank" rel="noreferrer">
                        {item.title ?? item.sourceUrl}
                      </a>
                    </td>
                    <td className="small">{item.error}</td>
                    <td>
                      <span className={`badge ${item.available ? 'wait' : ''}`}>
                        {item.available ? 'live' : 'sold'}
                      </span>
                    </td>
                    <td className="small">{formatPacific(item.lastSeenAt, 'dateTime')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      <div>
        <h3>Last {detail.runs.length} refresh runs</h3>
        {detail.runs.length === 0 ? (
          <p className="muted small">No refresh runs recorded for this shop yet.</p>
        ) : (
          <div className="table-card scroller">
            <table>
              <thead>
                <tr>
                  <th>Finished (Pacific)</th>
                  <th>Status</th>
                  <th className="num">HTTP</th>
                  <th className="num">Found</th>
                  <th className="num">Added</th>
                  <th className="num">Changed</th>
                  <th className="num">Published</th>
                  <th className="num">Retired</th>
                  <th className="num">Skipped</th>
                  <th>Complete</th>
                  <th>Error</th>
                </tr>
              </thead>
              <tbody>
                {detail.runs.map((run) => (
                  <tr key={run.id}>
                    <td className="small">{formatPacific(run.finishedAt, 'dateTime')}</td>
                    <td>
                      <span
                        className={`badge ${
                          run.skipped ? '' : run.ok && !run.fatal ? 'ok' : 'bad'
                        }`}>
                        {run.skipped ? 'skipped' : run.ok && !run.fatal ? 'ok' : 'failed'}
                      </span>
                    </td>
                    <td className="num small">{run.httpStatus ?? '—'}</td>
                    <td className="num">{run.found}</td>
                    <td className="num">{run.added}</td>
                    <td className="num">{run.changed}</td>
                    <td className="num">{run.published}</td>
                    <td className="num">{run.retired}</td>
                    <td className="num">{run.skippedListings}</td>
                    <td className="small">
                      {run.complete === null ? '—' : run.complete ? 'yes' : 'no'}
                    </td>
                    <td className="small">{run.error ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

function FilterChip({
  label,
  active,
  onClick,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button type="button" className={active ? 'tab on' : 'tab'} onClick={onClick}>
      {label}
    </button>
  );
}
