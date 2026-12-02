// js/prompt-builder.js
// Arma UN prompt con todo lo que muestra la pestaña Agentes (ficha del negocio,
// estrategia, tareas, ideas) y le pide a la IA un informe .md en lenguaje simple
// con el plan semanal: días, horarios, qué publicar y cómo hacerlo.
// No llama a ninguna API: solo arma texto y lo copia.

import { clientsCache, sb, selectedClientId } from "./state.js";
import { normalizeUrl } from "./utils.js";

// Ficha del negocio: el nombre está en socialbot_clients; tema, tono y base de
// conocimiento están en socialbot_ai_settings (pestaña "Config. IA").
let aiSettings = {};
async function loadAiSettings(){
  aiSettings = {};
  const id = selectedClientId;
  if(!id) return;
  const { data } = await sb.from('socialbot_ai_settings')
    .select('topics, tone, knowledge_base').eq('client_id', id).limit(1);
  if(id === selectedClientId) aiSettings = (data && data[0]) || {};
}

function getClient(){
  const c = clientsCache[selectedClientId]?.client || {};
  return { ...c, ...Object.fromEntries(Object.entries(aiSettings).filter(([, v]) => v)) };
}

// Los marcadores [[PLANOS_...]] / [[PRECIOS_...]] los reemplaza el webhook del bot con
// datos de otra base; acá no existen. Se quitan para que la IA no invente precios.
function cleanKb(txt){
  return String(txt)
    .replace(/\[\[[A-Z0-9_]+\]\]/g, '(lista de preços não incluída neste prompt: NÃO cite valores nem preços)')
    // La regla "nunca mencionar nombres" se conserva, pero sin mandar los nombres reales a la IA externa.
    .replace(/nem o meu nome,[^.]*?(?=\. |\.$|\.\n|$)/i, 'nem o nome do dono nem o da sócia');
}

function strategyBlock(s){
  if(!s) return 'ESTRATEGIA DEL MES: (todavía no hay estrategia; usá solo la ficha del negocio).';
  const lines = ['ESTRATEGIA DEL MES' + (s.status === 'draft' ? ' (borrador, sin aprobar)' : '') + ':'];
  if(s.objective) lines.push(`- Objetivo: ${s.objective}`);
  const pillars = Array.isArray(s.pillars) ? s.pillars : [];
  if(pillars.length) lines.push('- Pilares de contenido (peso %): ' + pillars.map(p => `${p.name || p.key} ${p.weight}%`).join('; '));
  const mix = s.format_mix && typeof s.format_mix === 'object' ? Object.entries(s.format_mix) : [];
  if(mix.length) lines.push('- Mix de formatos: ' + mix.map(([k, v]) => `${k} ${v}%`).join(', '));
  if(s.tone_notes) lines.push(`- Tono: ${s.tone_notes}`);
  const avoid = Array.isArray(s.avoid) ? s.avoid : [];
  if(avoid.length) lines.push('- Evitar: ' + avoid.join('; '));
  if(s.rationale) lines.push(`- Por qué la IA propuso esto: ${s.rationale}`);
  return lines.join('\n');
}

const OPEN_ST = ['pending', 'needs_approval'];

function taskLine(t){
  const p = t.payload || {};
  const bits = [];
  if(p.area) bits.push(`tema: ${p.area}`);
  if(p.confidence) bits.push(`confianza de la IA: ${p.confidence}`);
  if(t.priority === 1) bits.push('prioridad alta');
  return `- ${t.title}${bits.length ? ` [${bits.join(' | ')}]` : ''}${p.reason ? `\n    Motivo: ${p.reason}` : ''}`;
}

// Fecha de hoy en horario de Brasil (Santa Catarina), para que la IA sepa desde qué día armar el plan.
function todayBr(){
  try{
    return new Intl.DateTimeFormat('es-AR', { timeZone: 'America/Sao_Paulo', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date());
  }catch{ return ''; }
}

function buildPrompt({ strategy, tasks, lang, notes }){
  const c = getClient();
  const open = (tasks || []).filter(t => OPEN_ST.includes(t.status) && t.task_type !== 'approve_strategy');
  const toReview = open.filter(t => t.autonomy === 'propose' || t.autonomy === 'auto');
  const ideas = open.filter(t => t.autonomy === 'suggest_only' || t.autonomy === 'alert_only');
  const biz = [
    `NEGOCIO: ${c.name || '(sin nombre)'}`,
    c.topics ? `- Temas / servicios: ${c.topics}` : '',
    c.tone ? `- Tono de marca: ${c.tone}` : '',
    c.knowledge_base ? `- Información real del negocio:\n${cleanKb(c.knowledge_base)}` : '',
  ].filter(Boolean).join('\n');
  const logo = c.logo_url ? normalizeUrl(c.logo_url) : '';
  const brand = [
    'MARCA (para el diseño de videos e imágenes; copiá estos datos tal cual en cada prompt de la sección 7):',
    `- Logo (link): ${logo || '[COMPLETAR]'}`,
    `- Colores (HEX): ${c.brand_colors || '[COMPLETAR]'}`,
  ].join('\n');

  return [
    `Actuá como la jefa/jefe de marketing de una agencia de redes sociales (La Visual MK). Vas a dirigir la agencia estas semanas: decidís qué se publica, cuándo y cómo, y me guiás paso a paso.`,
    `Quien te habla es Federico: programador y técnico, NO sabe de marketing y tiene poco tiempo. Hablame en español simple, sin jerga (si usás un término técnico, explicalo en una línea). La agencia todavía no tiene clientes externos: los clientes actuales son la propia agencia y negocios de Federico.`,
    todayBr() ? `HOY ES: ${todayBr()} (hora de Brasil, Santa Catarina). Si hoy no es lunes, armá los 7 días del programa empezando mañana, con la fecha de cada día.` : '',
    '',
    biz,
    '',
    brand,
    '',
    strategyBlock(strategy),
    '',
    `TAREAS PARA REVISAR (las generó la IA; Federico decide si las hace o las descarta):`,
    toReview.length ? toReview.map(taskLine).join('\n') : '- (ninguna)',
    '',
    `IDEAS Y AVISOS (sugerencias menos seguras):`,
    ideas.length ? ideas.map(taskLine).join('\n') : '- (ninguna)',
    notes ? `\nNOTAS DE FEDERICO PARA ESTA SEMANA:\n${notes}` : '',
    '',
    `LO QUE NECESITO: un archivo .md para imprimir o tener abierto, con estas secciones (las secciones 1 a 6 ocupan máximo 2 páginas; la 7 puede ser más larga):`,
    `1. RESUMEN: 5 líneas sobre cómo está este cliente y qué es lo más importante esta semana.`,
    `2. QUÉ HACER CON CADA TAREA E IDEA DEL PANEL: una línea por cada una, diciendo si marcarla Hecha, Descartar o Vista, y por qué. Si algo parece un falso positivo o tiene pocos datos, decilo claro.`,
    `3. PROGRAMA SEMANAL: tabla de lunes a domingo con: DÍA | HORA (zona horaria de Brasil, Santa Catarina) | QUÉ PUBLICAR (formato, pilar e idea con su gancho) | CÓMO HACERLO (3 pasos cortos: qué grabar o preparar, con qué material, cuánto tarda) | QUIÉN (Federico, la IA o la socia). Respetá el mix de formatos de la estrategia (con 3 publicaciones, repartilos redondeando al más cercano; si hay un formato con poco %, no lo fuerces), solo 3 publicaciones por semana al empezar (4 como máximo): la constancia importa más que la cantidad. Asumí que Federico tiene unos 30 a 45 minutos por día, porque tiene poco tiempo, salvo que las notas digan otra cosa. Hacé el plan lo más liviano posible. Si no hay datos de mejores horarios, usá horarios comunes y marcalos como "hipótesis a probar".`,
    `4. LISTO PARA COPIAR: para cada publicación del programa, el texto en pantalla, el caption y 5 a 8 hashtags, ya escritos en ${lang}. Si es reel: el texto en pantalla escena por escena (3 a 5 escenas). Si es carrusel: el texto de cada slide (5 a 7 slides). Si es historia: el texto de cada frame (3 a 5 frames). El caption termina con una llamada a la acción clara (comentar o escribir por DM) y, si la ficha lo permite, el contacto.`,
    `5. RUTINA DIARIA: qué hago cada día en 15 minutos (responder mensajes y comentarios, revisar el panel, etc.) y a qué hora.`,
    `6. CÓMO SABER SI FUNCIONÓ: 3 números simples para mirar el domingo y qué sería una buena señal. Sé honesto: si hay pocos datos, decilo.`,
    `7. CREAR CON IA: Federico NO edita video ni diseña: la IA entrega el archivo terminado. Para cada publicación del programa (reel, carrusel, imagen o historia), un bloque con:`,
    `   a) HERRAMIENTA: pedir el archivo final (MP4 vertical 1080x1920 para reel; PNG 1080x1350 para carrusel o imagen; 1080x1920 para historia). Sugerí una IA que pueda crear y devolver archivos (por ejemplo Claude en una sesión con herramientas de archivos; Gemini u otra solo si genera video). Aclará que un chat común puede no poder editar videos subidos: en ese caso que Federico pida solo el guion y los textos. Regla de contenido: lo que muestra el producto (pantallas LED, panel de control, locales, clientes, resultados) tiene que salir de clips o fotos REALES de Federico; la IA puede crear por su cuenta solo animación gráfica (fondos de marca, texto animado, íconos simples, barras o contadores abstractos) y nunca simular pantallas, paneles, locales, personas ni resultados reales.`,
    `   b) QUÉ ENTREGARLE A LA IA: lista corta con (1) el prompt de abajo, (2) los clips o fotos reales que ya tenga, indicando a qué escena corresponde cada uno, (3) el logo (que ya va como link dentro del prompt; si la IA no puede abrir links, adjuntar el archivo del logo). Si no tiene clip para una escena, el prompt le dice a la IA que la cree como animación gráfica, o que le pida a Federico un clip puntual (máximo 3 clips, de 5 a 10 segundos, con el celular, diciendo exactamente qué grabar).`,
    `   c) PROMPT LISTO PARA PEGAR: en un bloque de código, en español, ya completado con los datos de ESA publicación y los datos reales de la ficha del negocio (nombre, tono, diferenciales, contacto, prohibiciones) y de la sección MARCA (link del logo y colores HEX, que la IA debe usar en el diseño), para pegar tal cual sin editar. Tiene que pedir: primero, una lista corta de los clips reales que necesita de Federico (solo los imprescindibles); después, el archivo terminado: para reel, MP4 vertical de 15 a 25 segundos con el texto en pantalla de la sección 4 (grande, legible, con subtítulos), sin música con derechos de autor (si no tiene música libre, sin audio y que avise) y una portada PNG; para carrusel o imagen, un PNG por slide con el texto de la sección 4; para historia, un PNG por frame. En todos, textos en ${lang}, sin inventar datos, precios, testimonios ni imágenes falsas del producto.`,
    '',
    `REGLAS:`,
    `- No inventes datos, precios, clientes, resultados ni testimonios. Usá solo lo que está acá; si falta algo, escribí [COMPLETAR].`,
    `- No prometas resultados. Los datos y diferenciales de la ficha se pueden usar tal cual, pero no los conviertas en garantías absolutas (evitá "garantizado", "100%", "cero fallas" y parecidos).`,
    `- Respetá las prohibiciones de la ficha del negocio (por ejemplo: no citar precios que no estén en la lista, no mencionar nombres de personas). Eso vale para todos los textos publicables y para los prompts de la sección 7.`,
    `- Evitá lo que la estrategia dice que no funcionó (por ejemplo, ganchos en forma de pregunta).`,
    `- Directo y práctico: prefiero acciones concretas antes que teoría.`,
  ].filter(l => l !== undefined && l !== null).join('\n').replace(/\n{3,}/g, '\n\n');
}

function openPromptModal({ strategy, tasks }){
  const old = document.getElementById('promptModal');
  if(old) old.remove();

  const wrap = document.createElement('div');
  wrap.id = 'promptModal';
  wrap.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.75);z-index:9999;display:flex;align-items:center;justify-content:center;padding:16px;';
  wrap.innerHTML = `
    <div style="background:var(--dark2,#111);border:1px solid var(--gold,#c9a227);border-radius:12px;max-width:720px;width:100%;max-height:92vh;overflow:auto;padding:18px;">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
        <strong style="color:var(--gold,#c9a227);">Plan de la semana</strong>
        <button type="button" class="secondary" id="pmClose">Cerrar</button>
      </div>
      <div class="meta-row" style="margin-top:6px;">1) Copiá el prompt. 2) Pegalo en Claude. 3) Te devuelve el plan con días, horarios y textos listos. 4) Al final del plan hay una sección \"CREAR CON IA\": pegá el bloque de cada publicación en la IA, con tus clips, y te devuelve el video o las imágenes terminados.</div>
      <label style="display:block;margin:12px 0 6px;">Notas de esta semana (opcional: tiempo disponible, eventos, cosas que ya publicaste)
        <input type="text" id="pmNotes" style="width:100%;" placeholder="Ej: solo tengo 30 min por día, el jueves viajo">
      </label>
      <textarea id="pmText" readonly style="width:100%;min-height:240px;font-size:13px;"></textarea>
      <div class="btn-row" style="flex-wrap:wrap;">
        <button type="button" id="pmCopy">📋 Copiar</button>
        <button type="button" class="secondary" data-ai="claude">Abrir Claude</button>
      </div>
      <div class="meta-row" id="pmMsg"></div>
    </div>`;
  document.body.appendChild(wrap);

  const $ = id => wrap.querySelector('#' + id);
  const LANG = 'portugués de Brasil';
  const refresh = () => {
    $('pmText').value = buildPrompt({ strategy, tasks, lang: LANG, notes: $('pmNotes').value.trim() });
  };
  $('pmNotes').addEventListener('input', refresh);
  refresh();
  loadAiSettings().then(refresh).catch(() => {});

  const copy = async () => {
    const text = $('pmText').value;
    try { await navigator.clipboard.writeText(text); }
    catch { $('pmText').select(); document.execCommand('copy'); }
    $('pmMsg').textContent = '✅ Copiado. Pegalo en la IA (Ctrl+V).';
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
    };
    window.open(urls[btn.dataset.ai], '_blank', 'noopener');
  }));
}

export { buildPrompt, openPromptModal };
