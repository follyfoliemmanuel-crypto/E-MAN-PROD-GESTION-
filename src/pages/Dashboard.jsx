import React, { useState } from 'react';
import { Plus, TrendingUp, TrendingDown, AlertCircle, AlertTriangle, ArrowRight, Printer } from 'lucide-react';
import { api, fcfa, dfr, monthLabel, num } from '../lib.js';
import { useApp, useData, PageHead, Button, Card, Kpi, Link, navigate, Loading, ErrorBox, OrderBadge, Empty } from '../ui.jsx';

const MONTHS = ['Jan', 'Fév', 'Mar', 'Avr', 'Mai', 'Juin', 'Juil', 'Août', 'Sep', 'Oct', 'Nov', 'Déc'];

function short(n) { return n >= 1e6 ? `${num(Math.round(n / 1e5) / 10)} M` : n >= 1e3 ? `${num(Math.round(n / 1e3))} k` : String(n); }

function RevenueChart({ data }) {
  const [hover, setHover] = useState(null);
  const max = Math.max(...data.map((d) => d.ht), 3000);
  const step = Math.pow(10, Math.floor(Math.log10(max))); const top = Math.ceil(max / step) * step;
  const ticks = [0, top / 3, (2 * top) / 3, top];
  const W = 640, H = 260, L = 52, B = 28, T = 10, bw = (W - L) / Math.max(data.length, 6);
  const y = (v) => T + (H - T - B) * (1 - v / top);
  return (
    <div className="chart">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Chiffre d’affaires HT par mois : ${data.map((d) => `${MONTHS[d.month - 1]} ${fcfa(d.ht)}`).join(', ')}`}>
        {ticks.map((t) => <g key={t}><line x1={L} x2={W} y1={y(t)} y2={y(t)} className="grid" /><text x={L - 8} y={y(t) + 4} className="axis" textAnchor="end">{short(t)}</text></g>)}
        {data.map((d, i) => {
          const x = L + i * bw + bw * 0.2, w = bw * 0.6, h = Math.max(H - B - y(d.ht), d.ht ? 2 : 0);
          return (
            <g key={d.month} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
              <rect x={L + i * bw} y={T} width={bw} height={H - T - B} fill="transparent" />
              <path d={h > 4 ? `M${x},${H - B} v${-(h - 4)} a4,4 0 0 1 4,-4 h${w - 8} a4,4 0 0 1 4,4 v${h - 4} z` : `M${x},${H - B} v${-h} h${w} v${h} z`} className={`bar ${hover === i ? 'on' : ''}`} />
              <text x={x + w / 2} y={H - 8} className={`axis ${i === data.length - 1 ? 'strong' : ''}`} textAnchor="middle">{MONTHS[d.month - 1]}</text>
            </g>
          );
        })}
      </svg>
      {hover !== null && <div className="tip" style={{ left: `${((L + hover * bw + bw / 2) / W) * 100}%` }}><strong>{MONTHS[data[hover].month - 1]}</strong> {fcfa(data[hover].ht)}</div>}
    </div>
  );
}

export default function Dashboard() {
  const app = useApp();
  const { data: d, error, loading, reload } = useData(() => api('dashboard', 'summary', { query: { site: app.site } }), [app.site]);
  const money = app.can('money.read');
  if (loading && !d) return <Loading />;
  if (error) return <ErrorBox error={error} retry={reload} />;
  const r = d.revenue; const delta = r && r.prev_month_ht > 0 ? ((r.month_ht - r.prev_month_ht) / r.prev_month_ht) * 100 : null;
  const alerts = [
    ...(d.overdue || []).map((i) => ({ to: `/facturation/${i.id}`, icon: AlertCircle, title: `${i.client_name} — ${fcfa(i.due)}`, sub: `Échéance ${dfr(i.due_date)} · ${i.number}` })),
    ...d.stock.low.map((s) => ({ to: `/stock/${s.id}`, icon: AlertTriangle, title: `Stock bas : ${s.name}`, sub: `${num(s.quantity)} ${s.unit} (seuil ${num(s.alert_threshold)})` })),
  ];
  return (
    <>
      <PageHead title="Tableau de bord" sub={`Vue d’ensemble de l’activité — ${monthLabel()}${app.site ? ' · ' + app.siteName(+app.site) : ''}`}
        actions={app.can('orders.write') && <Button variant="primary" icon={Plus} onClick={() => navigate('/commandes/nouvelle')}>Nouvelle commande</Button>} />
      {d.account_requests > 0 && <p className="alert alert-info"><span>{d.account_requests === 1 ? 'Une demande de compte attend' : `${d.account_requests} demandes de compte attendent`} votre validation.</span> <Link to="/parametres?section=users">Voir les demandes</Link></p>}
      {d.report && Date.now() - new Date(d.report.generated_at) < 4 * 86400000 && (
        <p className="alert alert-info"><span>Le rapport d’activités de la semaine du {dfr(d.report.period_from)} au {dfr(d.report.period_to)} est prêt.</span> <Link to={`/rapports/${d.report.id}`}>Lire le rapport</Link></p>
      )}
      <div className="kpis">
        {money && <Kpi label="Chiffre d’affaires HT (mois)" value={fcfa(r.month_ht)}
          note={delta === null ? 'Facturé ce mois-ci' : <span className={delta >= 0 ? 'up' : 'down'}>{delta >= 0 ? <TrendingUp size={16} aria-hidden="true" /> : <TrendingDown size={16} aria-hidden="true" />} {delta >= 0 ? '+' : ''}{num(Math.round(delta * 10) / 10)} % vs mois dernier</span>} />}
        <Kpi label="Commandes en cours" value={d.orders.active} note={`${d.orders.urgent} urgente${d.orders.urgent > 1 ? 's' : ''}${d.orders.late ? ` · ${d.orders.late} en retard` : ''}`} />
        {money && <Kpi label="Factures impayées" value={fcfa(d.unpaid.amount)} tone={d.unpaid.amount > 0 ? 'red' : ''} note={`${d.unpaid.late_count} facture${d.unpaid.late_count > 1 ? 's' : ''} en retard`} />}
        <Kpi label="Alertes stock" value={`${d.stock.low_count} matière${d.stock.low_count > 1 ? 's' : ''}`} tone={d.stock.low_count ? 'red' : ''} note={d.stock.low.slice(0, 2).map((s) => s.name).join(', ') || 'Tout est au-dessus des seuils'} />
      </div>
      <div className={`grid-2 ${money ? '' : 'one'}`}>
        {money && <Card title="Évolution du chiffre d’affaires HT (FCFA)" actions={<span className="chip">Mensuel</span>}>
          <p className="muted small">Exercice {new Date().getFullYear()} — factures émises</p>
          <RevenueChart data={d.monthly} />
        </Card>}
        <Card title="Alertes & paiements en retard">
          {alerts.length === 0 ? <p className="muted">Aucune alerte. Tout est à jour.</p> : (
            <ul className="alerts">{alerts.slice(0, 6).map((a, i) => <li key={i}><Link to={a.to}><a.icon size={20} aria-hidden="true" /><span><strong>{a.title}</strong><span>{a.sub}</span></span></Link></li>)}</ul>
          )}
          <Link to="/stock" className="more">Voir le stock <ArrowRight size={16} aria-hidden="true" /></Link>
        </Card>
      </div>
      <Card title="Commandes d’impression récentes" actions={<Link to="/commandes">Tout voir</Link>} pad={false}>
        {d.recent.length === 0 ? <Empty icon={Printer} title="Aucune commande pour l’instant" /> : (
          <div className="table-wrap"><table>
            <thead><tr><th>N° commande</th><th>Client</th><th>Prestation</th><th>Échéance</th>{money && <th className="num">Montant TTC</th>}<th>Statut</th></tr></thead>
            <tbody>{d.recent.map((o) => (
              <tr key={o.id} className="clickable" onClick={() => navigate(`/commandes/${o.id}`)}>
                <td><Link to={`/commandes/${o.id}`} className="strong-link">{o.number}</Link>{o.priority === 'urgente' && <span className="dot-red" title="Urgente" />}</td>
                <td>{o.client_name}</td><td>{o.service_type}{o.format ? ` ${o.format}` : ''} ({num(o.quantity)})</td><td>{dfr(o.due_date)}</td>
                {money && <td className="num strong">{fcfa(o.total_ttc)}</td>}<td><OrderBadge s={o.status} /></td>
              </tr>))}</tbody>
          </table></div>
        )}
      </Card>
    </>
  );
}
