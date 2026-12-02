// js/agent-panel.js
// Pestaña "Agentes": tareas del coordinador (socialbot_agent_tasks) y
// estrategias mensuales (socialbot_strategy) del cliente elegido en el
// selector de arriba.
//
// Lectura: select directo (RLS "owner sees own ..." de 0045_agent_panel_access.sql).
// Escritura: SOLO por las RPC de esa migración (security definer, verifican que
// el cliente sea de la agencia), nunca con .update() directo:
//   - socialbot_review_agent_task(p_task_id, p_status)  -> 'pending' | 'done' | 'rejected'
//   - socialbot_approve_strategy(p_id) / socialbot_reject_strategy(p_id)
// Las tareas 'approve_strategy' no se resuelven desde acá como tarea: se
// resuelven aprobando/rechazando la estrategia (la RPC cierra la tarea sola).

import { sb, selectedClientId } from "./state.js";
import { setBadgeCount } from "./badges.js";
import { openPromptModal } from "./prompt-builder.js";

const esc = s => String(s ?? '').replace(/[&<>"']/g, ch => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[ch]));

const AREA_LABEL = {
  formato: 'Formato', gancho: 'Gancho', horario: 'Horario',
  pilar: 'Pilar de contenido', leads: 'Leads', otro: 'Otro',
};
const CONFIDENCE_LABEL = { alta: 'confianza alta', media: 'confianza media', baja: 'confianza baja' };
const FORMAT_LABEL = { reel: 'Reels', image: 'Imágenes', carousel: 'Carruseles', video: 'Video', story: 'Historias' };
const STRATEGY_STATUS = {
  draft:    { label: '📝 borrador', cls: '' },
  approved: { label: '✅ vigente',  cls: '' },
  rejected: { label: '❌ rechazada', cls: 'off' },
  archived: { label: '🗄 archivada', cls: 'off' },
};
const OPEN = ['pending', 'needs_approval'];

// Última carga, para armar prompts sin volver a consultar Supabase.
let lastData = { strategies: [], tasks: [] };

function monthLabel(isoDate){
  if(!isoDate) return '';
  const d = new Date(isoDate + 'T00:00:00');
  return d.toLocaleDateString('es-AR', { month: 'long', year: 'numeric' });
}

// ---------------------------------------------------------------------------
// Estrategias
// ---------------------------------------------------------------------------
function strategyCardHtml(s){
  const st = STRATEGY_STATUS[s.status] || { label: esc(s.status), cls: 'off' };
  const pillars = Array.isArray(s.pillars) ? s.pillars : [];
  const maxW = Math.max(1, ...pillars.map(p => Number(p.weight) || 0));
  const mix = s.format_mix && typeof s.format_mix === 'object' ? Object.entries(s.format_mix) : [];
  const avoid = Array.isArray(s.avoid) ? s.avoid : [];
  const isDraft = s.status === 'draft';

  return `
    <div class="card ${isDraft ? 'pending' : ''}">
      <div class="card-row">
        <strong>${esc(monthLabel(s.period_month))} · v${esc(s.version)}</strong>
        <span><span class="pill ${st.cls}">${st.label}</span></span>
      </div>
      ${s.objective ? `<div style="margin-top:8px;"><strong>Objetivo:</strong> ${esc(s.objective)}</div>` : ''}

      ${pillars.length ? `
        <div class="metric-title">Pilares (peso %)</div>
        ${pillars.map(p => `
          <div class="agent-pillar">
            <div class="agent-pillar-name">${esc(p.name || p.key)}</div>
            <div class="agent-pillar-bar"><span style="width:${Math.round(((Number(p.weight) || 0) / maxW) * 100)}%"></span></div>
            <div class="agent-pillar-w">${esc(p.weight)}</div>
          </div>`).join('')}` : ''}

      ${mix.length ? `
        <div class="metric-title">Mix de formatos</div>
        <div>${mix.map(([k, v]) => `<span class="pill" style="margin:0 6px 4px 0;">${esc(FORMAT_LABEL[k] || k)} ${esc(v)}%</span>`).join('')}</div>` : ''}

      ${s.tone_notes ? `<div class="metric-title">Tono</div><div class="meta-row" style="margin-top:0;">${esc(s.tone_notes)}</div>` : ''}
      ${avoid.length ? `<div class="metric-title">Evitar</div><ul class="meta-row" style="margin:2px 0 0 18px; padding:0;">${avoid.map(a => `<li>${esc(a)}</li>`).join('')}</ul>` : ''}
      ${s.rationale ? `<details><summary>Por qué esta estrategia</summary><div class="meta-row" style="white-space:pre-wrap;">${esc(s.rationale)}</div></details>` : ''}

      <div class="btn-row" style="flex-wrap:wrap;">
        ${isDraft ? `<button type="button" onclick="approveStrategy('${s.id}')">Aprobar</button>
        <button type="button" class="reject" onclick="rejectStrategy('${s.id}')">Rechazar</button>` : ''}
        <button type="button" class="secondary" onclick="openContentPrompt('strategy','${s.id}')">🎬 Prompt de contenido</button>
      </div>
    </div>`;
}

// ---------------------------------------------------------------------------
// Tareas
// ---------------------------------------------------------------------------
function taskPills(t){
  const p = t.payload || {};
  const out = [];
  if(p.area) out.push(`<span class="pill off">${esc(AREA_LABEL[p.area] || p.area)}</span>`);
  if(p.confidence) out.push(`<span class="pill ${p.confidence === 'alta' ? '' : 'off'}">${esc(CONFIDENCE_LABEL[p.confidence] || p.confidence)}</span>`);
  if(t.priority === 1) out.push('<span class="pill">prioridad alta</span>');
  return out.join('');
}

function taskCardHtml(t, mode){
  // mode: 'review' (autonomy propose) | 'idea' (suggest_only / alert_only) | 'closed'
  const p = t.payload || {};
  let buttons = '';
  if(mode === 'review'){
    buttons = `
      <button type="button" onclick="reviewAgentTask('${t.id}','done')">Hecha</button>
      <button type="button" class="reject" onclick="reviewAgentTask('${t.id}','rejected')">Descartar</button>`;
  } else if(mode === 'idea'){
    buttons = `
      <button type="button" class="secondary" onclick="reviewAgentTask('${t.id}','done')">Vista</button>
      <button type="button" class="secondary" onclick="reviewAgentTask('${t.id}','rejected')">Descartar</button>`;
  } else if(t.task_type !== 'approve_strategy' && ['done', 'rejected'].includes(t.status)){
    buttons = `<button type="button" class="secondary" onclick="reviewAgentTask('${t.id}','pending')">Reabrir</button>`;
  }
  if(mode !== 'closed'){
    buttons += `<button type="button" class="secondary" onclick="openContentPrompt('task','${t.id}')">🎬 Prompt</button>`;
  }
  const closedPill = mode === 'closed'
    ? `<span class="pill off">${esc({ done:'✅ hecha', rejected:'❌ descartada', cancelled:'⛔ cancelada' }[t.status] || t.status)}</span>` : '';
  return `
    <div class="card" ${mode === 'closed' ? 'style="opacity:0.85;"' : ''}>
      <div class="card-row">
        <strong>${esc(t.title)}</strong>
        <span>${taskPills(t)}${closedPill}</span>
      </div>
      ${p.reason ? `<div class="meta-row">${esc(p.reason)}</div>` : ''}
      ${buttons ? `<div class="btn-row">${buttons}</div>` : ''}
    </div>`;
}

// ---------------------------------------------------------------------------
// Carga + render
// ---------------------------------------------------------------------------
async function loadAgentPanel(){
  const box = document.getElementById('agentPanel');
  const badge = document.getElementById('agentBadge');
  if(!box) return;
  const clientId = selectedClientId;
  if(!clientId){ box.innerHTML = '<div class="meta-row">Elegí un cliente arriba.</div>'; if(badge) setBadgeCount(badge, 0); return; }

  const [stratRes, tasksRes] = await Promise.all([
    sb.from('socialbot_strategy').select('*').eq('client_id', clientId)
      .order('period_month', { ascending: false }).order('version', { ascending: false }).limit(12),
    sb.from('socialbot_agent_tasks').select('*').eq('client_id', clientId)
      .order('priority', { ascending: true }).order('created_at', { ascending: false }).limit(100),
  ]);
  if(clientId !== selectedClientId) return; // cambió el cliente mientras cargaba

  if(stratRes.error || tasksRes.error){
    const msg = (stratRes.error || tasksRes.error).message;
    box.innerHTML = `<div class="card"><div class="meta-row status-failed">No se pudo cargar: ${esc(msg)}</div></div>`;
    return;
  }
  const strategies = stratRes.data || [];
  const tasks = tasksRes.data || [];
  lastData = { strategies, tasks };

  // Las tareas approve_strategy se resuelven desde la estrategia, no se listan aparte.
  const real = tasks.filter(t => t.task_type !== 'approve_strategy');
  const open = real.filter(t => OPEN.includes(t.status));
  const toReview = open.filter(t => t.autonomy === 'propose' || t.autonomy === 'auto');
  const ideas = open.filter(t => t.autonomy === 'suggest_only' || t.autonomy === 'alert_only');
  const closed = real.filter(t => !OPEN.includes(t.status)).slice(0, 30);

  const drafts = strategies.filter(s => s.status === 'draft');
  const approved = strategies.filter(s => s.status === 'approved');
  const history = strategies.filter(s => ['archived', 'rejected'].includes(s.status));

  // Badge: lo que espera una decisión (estrategias en borrador + tareas a revisar).
  if(badge) setBadgeCount(badge, drafts.length + toReview.length);

  const none = txt => `<div class="meta-row">${txt}</div>`;
  box.innerHTML = `
    <h3 class="agent-h">Estrategia del mes</h3>
    ${drafts.length ? `<div class="meta-row" style="margin:-6px 0 8px;">Aprobar una estrategia archiva los otros borradores del mismo mes.</div>` : ''}
    ${drafts.map(strategyCardHtml).join('')}
    ${approved.map(strategyCardHtml).join('')}
    ${(!drafts.length && !approved.length) ? none('Todavía no hay estrategia para este cliente.') : ''}
    ${history.length ? `<details><summary>Historial de estrategias (${history.length})</summary>${history.map(strategyCardHtml).join('')}</details>` : ''}

    <h3 class="agent-h">Tareas para revisar${toReview.length ? ` (${toReview.length})` : ''}</h3>
    ${toReview.length ? toReview.map(t => taskCardHtml(t, 'review')).join('') : none('No hay tareas pendientes de revisión.')}

    ${ideas.length ? `<h3 class="agent-h">Ideas y avisos (${ideas.length})</h3>${ideas.map(t => taskCardHtml(t, 'idea')).join('')}` : ''}

    ${closed.length ? `<details><summary>Tareas resueltas (${closed.length})</summary>${closed.map(t => taskCardHtml(t, 'closed')).join('')}</details>` : ''}
  `;
}

// ---------------------------------------------------------------------------
// Acciones (todas por RPC)
// ---------------------------------------------------------------------------
async function reviewAgentTask(taskId, status){
  const { error } = await sb.rpc('socialbot_review_agent_task', { p_task_id: taskId, p_status: status });
  if(error){ alert(error.message); return; }
  loadAgentPanel();
}
async function approveStrategy(id){
  if(!confirm('¿Aprobar esta estrategia? Va a ser la vigente del mes y los otros borradores de ese mes se archivan.')) return;
  const { error } = await sb.rpc('socialbot_approve_strategy', { p_id: id });
  if(error){ alert(error.message); return; }
  loadAgentPanel();
}
async function rejectStrategy(id){
  if(!confirm('¿Rechazar esta estrategia?')) return;
  const { error } = await sb.rpc('socialbot_reject_strategy', { p_id: id });
  if(error){ alert(error.message); return; }
  loadAgentPanel();
}

// Abre el generador de prompt para una estrategia o una tarea.
// Para una tarea usa la estrategia vigente (o, si no hay, el último borrador).
function openContentPrompt(kind, id){
  const { strategies, tasks } = lastData;
  const current = strategies.find(s => s.status === 'approved') || strategies.find(s => s.status === 'draft') || null;
  if(kind === 'strategy'){
    openPromptModal({ strategy: strategies.find(s => s.id === id) || current, task: null });
  } else {
    openPromptModal({ strategy: current, task: tasks.find(t => t.id === id) || null });
  }
}

export { loadAgentPanel, reviewAgentTask, approveStrategy, rejectStrategy, openContentPrompt };

// Puente a window: los botones se generan como HTML con onclick="...".
window.reviewAgentTask = reviewAgentTask;
window.approveStrategy = approveStrategy;
window.rejectStrategy = rejectStrategy;
window.openContentPrompt = openContentPrompt;
