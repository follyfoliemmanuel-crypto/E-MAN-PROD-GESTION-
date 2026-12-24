import React, { useState } from 'react';
import { ClipboardList, FileText, FileSpreadsheet, RefreshCw, Eye } from 'lucide-react';
import { api, download, fcfa, num, dfr, dtfr, METHODS } from '../lib.js';
import { useData, PageHead, Button, Card, Kpi, Link, navigate, Loading, ErrorBox, Empty } from '../ui.jsx';

export function ReportsList() {
  const { data, error, loading, reload } = useData(() => api('reports', 'list'), []);
  if (loading && !data) return <Loading />;
  if (error) return <ErrorBox error={error} retry={reload} />;
  return (
    <>
      <PageHead title="Rapports d’activités" sub={`Créés automatiquement chaque vendredi à 20h. Prochain rapport : vendredi ${dfr(data.next)}.`}
        actions={<Button variant="primary" icon={Eye} onClick={() => navigate('/rapports/en-cours')}>Voir la semaine en cours</Button>} />
      <Card pad={false}>{data.items.length === 0 ? <Empty icon={ClipboardList} title="Aucun rapport pour l’instant">Le premier sera créé le vendredi {dfr(data.next)} à 20h.</Empty> : (
        <div className="table-wrap"><table><thead><tr><th>Semaine</th><th className="num">Commandes</th><th className="num">Livrées</th><th className="num">Facturé HT</th><th className="num">Encaissé</th><th className="num">Impayés</th><th>Créé le</th></tr></thead>
          <tbody>{data.items.map((r) => <tr key={r.id} className="clickable" onClick={() => navigate(`/rapports/${r.id}`)}><td><Link to={`/rapports/${r.id}`} className="strong-link">{dfr(r.period_from)} au {dfr(r.period_to)}</Link></td><td className="num">{r.total.orders}</td><td className="num">{r.total.delivered}</td><td className="num">{fcfa(r.total.invoiced_ht)}</td><td className="num strong">{fcfa(r.total.cash)}</td><td className="num">{fcfa(r.total.unpaid)}</td><td>{dtfr(r.generated_at)}</td></tr>)}</tbody></table></div>)}</Card>
    </>
  );
}

const Table = ({ title, head, rows, empty }) => (
  <Card title={title} pad={false}>{rows.length === 0 ? <p className="muted card-body">{empty}</p> : <div className="table-wrap"><table><thead><tr>{head.map(([h, n]) => <th key={h} className={n ? 'num' : ''}>{h}</th>)}</tr></thead><tbody>{rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j} className={head[j][1] ? 'num' : ''}>{c}</td>)}</tr>)}</tbody></table></div>}</Card>
);
const vs = (a, b) => (b > 0 ? `${a >= b ? '+' : ''}${num(Math.round((a - b) / b * 1000) / 10)} % par rapport à la semaine précédente` : 'Pas de semaine précédente à comparer');
const day = (iso) => new Date(iso + 'T00:00:00Z').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });

export function ReportDetail({ id }) {
  const { data: rep, error, loading, reload } = useData(() => api('reports', 'get', { query: { id } }), [id]);
  const [busy, setBusy] = useState(''); const [err, setErr] = useState(null);
  if (loading && !rep) return <Loading />;
  if (error) return <ErrorBox error={error} retry={reload} />;
  const r = rep.data, t = r.total, p = r.previous;
  const run = async (k, fn) => { setBusy(k); setErr(null); try { await fn(); } catch (e) { setErr(e); } setBusy(''); };
  return (
    <div className="stack report">
      <PageHead crumbs={[['Rapports d’activités', '/rapports'], [rep.live ? 'Semaine en cours' : `${dfr(r.from)} au ${dfr(r.to)}`]]} title={rep.live ? 'Semaine en cours' : 'Rapport d’activités'}
        sub={`Du ${dfr(r.from)} au ${dfr(r.to)} · ${rep.live ? 'chiffres provisoires, maintenant' : `arrêté le ${dtfr(rep.generated_at)}${rep.by ? ` par ${rep.by}` : ''}`}`}
        actions={<>
          {rep.live ? <Button icon={RefreshCw} onClick={reload}>Actualiser</Button> : <Button icon={RefreshCw} busy={busy === 'r'} onClick={() => run('r', async () => { await api('reports', 'refresh', { body: { id: rep.id } }); reload(); })}>Recalculer</Button>}
          <Button icon={FileSpreadsheet} busy={busy === 'x'} onClick={() => run('x', () => download('reports', 'xlsx', { id }))}>Excel</Button>
          <Button variant="primary" icon={FileText} busy={busy === 'p'} onClick={() => run('p', () => download('reports', 'pdf', { id }))}>Télécharger le PDF</Button>
        </>} />
      <ErrorBox error={err} />
      <div className="kpis">
        <Kpi label="Encaissé" value={fcfa(t.cash)} note={vs(t.cash, p.cash)} />
        <Kpi label="Facturé HT" value={fcfa(t.invoiced_ht)} note={vs(t.invoiced_ht, p.invoiced_ht)} />
        <Kpi label="Nouvelles commandes" value={num(t.orders)} note={`${fcfa(t.orders_ttc)} TTC · ${t.delivered} livrée${t.delivered > 1 ? 's' : ''}`} />
        <Kpi label="Impayés (total)" value={fcfa(t.unpaid)} tone={t.unpaid ? 'red' : ''} note={`${t.overdue_n} facture${t.overdue_n > 1 ? 's' : ''} en retard`} />
      </div>
      <Table title="Par site" head={[['Site'], ['Commandes', 1], ['Livrées', 1], ['En cours', 1], ['Facturé HT', 1], ['Encaissé', 1], ['Impayés', 1]]} rows={r.sites.map((s) => [s.name, s.orders, s.delivered, s.active, fcfa(s.invoiced_ht), fcfa(s.cash), fcfa(s.unpaid)])} />
      <div className="grid-2 even">
        <Table title="Jour par jour" head={[['Jour'], ['Commandes', 1], ['Encaissé', 1]]} rows={r.days.map((x) => [day(x.day), x.orders, fcfa(x.cash)])} />
        <Table title="Encaissements par mode" empty="Aucun encaissement." head={[['Mode'], ['Paiements', 1], ['Montant', 1]]} rows={r.methods.map((x) => [METHODS[x.method], x.n, fcfa(x.amount)])} />
        <Table title="Prestations les plus vendues" empty="Aucune commande." head={[['Prestation'], ['Commandes', 1], ['Montant TTC', 1]]} rows={r.services.map((x) => [x.name, x.n, fcfa(x.amount)])} />
        <Table title="Meilleurs clients" empty="Aucune commande." head={[['Client'], ['Commandes', 1], ['Montant TTC', 1]]} rows={r.clients.map((x) => [<Link to={`/clients/${x.id}`}>{x.name}</Link>, x.n, fcfa(x.amount)])} />
      </div>
      <Table title={`Équipe · ${r.new_clients} nouveau${r.new_clients > 1 ? 'x' : ''} client${r.new_clients > 1 ? 's' : ''} cette semaine`} empty="Aucune activité enregistrée." head={[['Membre'], ['Commandes créées', 1], ['Étapes validées', 1], ['Encaissé', 1]]} rows={r.team.map((x) => [x.name, x.orders, x.steps, fcfa(x.cash)])} />
      <div className="grid-2 even">
        <Table title="Factures en retard" empty="Aucune facture en retard." head={[['Facture'], ['Client'], ['Échéance'], ['Reste dû', 1]]} rows={r.overdue.map((x) => [<Link to={`/facturation/${x.id}`}>{x.number}</Link>, x.client, dfr(x.due_date), fcfa(x.due)])} />
        <Table title="Commandes en retard" empty="Aucune commande en retard." head={[['Commande'], ['Client'], ['Échéance']]} rows={r.late_orders.map((x) => [<Link to={`/commandes/${x.id}`}>{x.number}</Link>, x.client, dfr(x.due_date)])} />
        <Table title="Matières utilisées" empty="Aucune sortie de stock." head={[['Article'], ['Site'], ['Sorties', 1]]} rows={r.stock_used.map((x) => [x.name, x.site, `${num(x.used)} ${x.unit}`])} />
        <Table title="Stock à réapprovisionner" empty="Tout est au-dessus des seuils." head={[['Article'], ['Site'], ['En stock', 1], ['Seuil', 1]]} rows={r.low_stock.map((x) => [<Link to={`/stock/${x.id}`}>{x.name}</Link>, x.site, `${num(x.quantity)} ${x.unit}`, num(x.alert_threshold)])} />
      </div>
    </div>
  );
}
