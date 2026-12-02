// js/prompt-builder.js
// Convierte una estrategia / tarea del panel "Agentes" en un PROMPT listo para
// pegar en Claude, ChatGPT o Gemini (guion de reel, historias o carrusel).
// No llama a ninguna API: solo arma texto y lo copia al portapapeles.

import { clientsCache, sb, selectedClientId } from "./state.js";

const FORMATS = {
  reel: {
    label: 'Reel / video vertical (9:16)',
    spec: `FORMATO: Reel / video vertical 9:16, entre 15 y 30 segundos.
Para CADA idea entregame:
1. Gancho (primeros 2 segundos, texto en pantalla + lo que se ve).
2. Guion escena por escena con tiempos (ej. 0-2s, 2-6s...), indicando: toma/imagen, texto en pantalla y voz en off (si hay).
3. Llamado a la acción final (alineado con el objetivo del mes).
4. Caption listo para publicar + 5 a 8 hashtags.
5. Sugerencia de música/ritmo y de subtítulos.`,
  },
  story: {
    label: 'Historias (secuencia 9:16)',
    spec: `FORMATO: secuencia de Historias de Instagram/Facebook, de 3 a 5 frames verticales 9:16.
Para CADA secuencia entregame, frame por frame: imagen/video sugerido, texto en pantalla (corto), sticker o interacción (encuesta, caja de preguntas, enlace) y el llamado a la acción del último frame.`,
  },
  carousel: {
    label: 'Carrusel (4:5)',
    spec: `FORMATO: carrusel de 5 a 8 slides (4:5).
Para CADA carrusel entregame: título de portada con gancho, texto de cada slide (máx. 25 palabras por slide), idea visual de cada slide, slide final con llamado a la acción, caption y 5 a 8 hashtags.`,
  },
  image: {
    label: 'Imagen única (1:1 o 4:5)',
    spec: `FORMATO: imagen única.
Para CADA idea entregame: concepto visual, texto en la imagen (máx. 12 palabras), caption y 5 a 8 hashtags.`,
  },
};

const FORMAT_KEY = { reel: 'reel', video: 'reel', story: 'story', carousel: 'carousel', image: 'image' };

// Ficha del negocio: el nombre está en socialbot_clients; tema, tono y base de
// conocimiento están en socialbot_ai_settings (la pestaña "Config. IA").
let aiSettings = {};
async function loadAiSettings(){
  aiSettings = {};
  const id = selectedClientId;
  if(!id) return;
  const { data } = await sb.from('socialbot_ai_settings')
    .select('topics, tone, knowledge_base, default_hashtags').eq('client_id', id).limit(1);
  if(id === selectedClientId) aiSettings = (data && data[0]) || {};
}

function getClient(){
  const c = clientsCache[selectedClientId]?.client || {};
  return { ...c, ...Object.fromEntries(Object.entries(aiSettings).filter(([, v]) => v)) };
}

function strategyBlock(s){
  if(!s) return 'ESTRATEGIA DEL MES: (no hay estrategia aprobada todavía; usá solo la ficha del negocio).';
  const lines = ['ESTRATEGIA DEL MES' + (s.status === 'draft' ? ' (borrador)' : '') + ':'];
  if(s.objective) lines.push(`- Objetivo: ${s.objective}`);
  const pillars = Array.isArray(s.pillars) ? s.pillars : [];
  if(pillars.length) lines.push('- Pilares de contenido (peso %): ' + pillars.map(p => `${p.name || p.key} ${p.weight}%`).join('; '));
  const mix = s.format_mix && typeof s.format_mix === 'object' ? Object.entries(s.format_mix) : [];
  if(mix.length) lines.push('- Mix de formatos: ' + mix.map(([k, v]) => `${k} ${v}%`).join(', '));
  if(s.tone_notes) lines.push(`- Tono: ${s.tone_notes}`);
  const avoid = Array.isArray(s.avoid) ? s.avoid : [];
  if(avoid.length) lines.push('- Evitar: ' + avoid.join('; '));
  return lines.join('\n');
}

function taskBlock(t){
  if(!t) return '';
  const p = t.payload || {};
  const lines = ['TAREA / IDEA A DESARROLLAR:', `- ${t.title}`];
  if(p.reason) lines.push(`- Motivo (según el análisis): ${p.reason}`);
  if(p.area) lines.push(`- Área: ${p.area}`);
  return lines.join('\n');
}

// Los marcadores [[PLANOS_IMPACTO_TV]] / [[PRECIOS_...]] los reemplaza el webhook del bot
// con datos de otra base; acá no existen. Se quitan para no dejar un hueco que la IA
// podría rellenar inventando precios.
function cleanKb(txt){
  return String(txt).replace(/\[\[[A-Z0-9_]+\]\]/g, '(lista de preços não incluída neste prompt: NÃO cite valores nem preços)');
}

function buildPrompt({ strategy, task, format, lang, count }){
  const c = getClient();
  const f = FORMATS[format] || FORMATS.reel;
  const biz = [
    `NEGOCIO: ${c.name || '(sin nombre)'}`,
    c.topics ? `- Temas / servicios: ${c.topics}` : '',
    c.tone ? `- Tono de marca: ${c.tone}` : '',
    c.knowledge_base ? `- Información real del negocio:\n${cleanKb(c.knowledge_base)}` : '',
  ].filter(Boolean).join('\n');

  return [
    `Actuá como director creativo de contenido para redes sociales de una agencia (La Visual MK).`,
    `Necesito que desarrolles ${count} idea${count > 1 ? 's' : ''} lista${count > 1 ? 's' : ''} para producir.`,
    '',
    biz,
    '',
    strategyBlock(strategy),
    task ? '\n' + taskBlock(task) : '',
    '',
    f.spec,
    '',
    `REGLAS:`,
    `- Escribí todo el contenido final (textos, caption, voz en off) en ${lang}.`,
    `- No inventes datos, precios, clientes, resultados ni testimonios. Usá solo lo que está en la ficha del negocio; si falta un dato, dejá un marcador [COMPLETAR].`,
    `- Respetá el tono y evitá lo que la estrategia dice que no funcionó.`,
    `- Que cada idea sea distinta de las demás (variá el gancho: no uses siempre pregunta).`,
    `- Al final, indicá cuál idea recomendás producir primero y por qué (1 línea).`,
  ].filter(l => l !== undefined).join('\n').replace(/\n{3,}/g, '\n\n');
}

function openPromptModal({ strategy, task }){
  const old = document.getElementById('promptModal');
  if(old) old.remove();

  const wrap = document.createElement('div');
  wrap.id = 'promptModal';
  wrap.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.75);z-index:9999;display:flex;align-items:center;justify-content:center;padding:16px;';
  wrap.innerHTML = `
    <div style="background:var(--dark2,#111);border:1px solid var(--gold,#c9a227);border-radius:12px;max-width:760px;width:100%;max-height:92vh;overflow:auto;padding:18px;">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
        <strong style="color:var(--gold,#c9a227);">Prompt para generar contenido</strong>
        <button type="button" class="secondary" id="pmClose">Cerrar</button>
      </div>
      <div class="meta-row" style="margin-top:6px;">Elegí formato, copiá el prompt y pegalo en Claude, ChatGPT o Gemini.</div>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:10px;margin:12px 0;">
        <label>Formato<select id="pmFormat">${Object.entries(FORMATS).map(([k, v]) => `<option value="${k}">${v.label}</option>`).join('')}</select></label>
        <label>Idioma del contenido<select id="pmLang"><option>portugués de Brasil</option><option>español</option><option>inglés</option></select></label>
        <label>Cantidad de ideas<select id="pmCount"><option>1</option><option selected>3</option><option>5</option></select></label>
      </div>
      <textarea id="pmText" readonly style="width:100%;min-height:300px;font-size:13px;"></textarea>
      <div class="btn-row" style="flex-wrap:wrap;">
        <button type="button" id="pmCopy">📋 Copiar prompt</button>
        <button type="button" class="secondary" data-ai="claude">Abrir Claude</button>
        <button type="button" class="secondary" data-ai="chatgpt">Abrir ChatGPT</button>
        <button type="button" class="secondary" data-ai="gemini">Abrir Gemini</button>
      </div>
      <div class="meta-row" id="pmMsg"></div>
    </div>`;
  document.body.appendChild(wrap);

  const $ = id => wrap.querySelector('#' + id);
  const initial = task?.payload?.area === 'formato' && FORMAT_KEY[task?.payload?.format] ? FORMAT_KEY[task.payload.format] : 'reel';
  $('pmFormat').value = initial;

  const refresh = () => {
    $('pmText').value = buildPrompt({
      strategy, task,
      format: $('pmFormat').value,
      lang: $('pmLang').value,
      count: Number($('pmCount').value),
    });
  };
  ['pmFormat', 'pmLang', 'pmCount'].forEach(id => $(id).addEventListener('change', refresh));
  refresh();
  loadAiSettings().then(refresh).catch(() => {});

  const copy = async () => {
    const text = $('pmText').value;
    try { await navigator.clipboard.writeText(text); }
    catch { $('pmText').select(); document.execCommand('copy'); }
    $('pmMsg').textContent = '✅ Prompt copiado. Pegalo en la IA que prefieras.';
  };
  $('pmCopy').addEventListener('click', copy);
  $('pmClose').addEventListener('click', () => wrap.remove());
  wrap.addEventListener('click', e => { if(e.target === wrap) wrap.remove(); });

  wrap.querySelectorAll('[data-ai]').forEach(btn => btn.addEventListener('click', async () => {
    await copy();
    const q = encodeURIComponent($('pmText').value);
    const short = q.length < 6000;
    const urls = {
      claude:  short ? `https://claude.ai/new?q=${q}` : 'https://claude.ai/new',
      chatgpt: short ? `https://chatgpt.com/?q=${q}`  : 'https://chatgpt.com/',
      gemini:  'https://gemini.google.com/app',
    };
    window.open(urls[btn.dataset.ai], '_blank', 'noopener');
    if(btn.dataset.ai === 'gemini' || !short) $('pmMsg').textContent = '✅ Prompt copiado. Pegalo con Ctrl+V / mantener pulsado en la IA.';
  }));
}

export { buildPrompt, openPromptModal };
