import { CONFIG } from './config.js';

export const $ = (seletor) => document.querySelector(seletor);

// ---------- Navegação entre telas ----------
const pilha = ['tela-camera'];
let aoTrocar = () => {};

export function aoTrocarTela(funcao) { aoTrocar = funcao; }

function mostrar(id) {
  document.querySelectorAll('.tela').forEach((t) => t.classList.toggle('ativa', t.id === id));
  aoTrocar(id);
}

export function irPara(id) {
  if (pilha.at(-1) === id) return mostrar(id);
  pilha.push(id);
  mostrar(id);
}

export function voltar() {
  if (pilha.length > 1) pilha.pop();
  mostrar(pilha.at(-1));
}

export function voltarParaCamera() {
  pilha.length = 1;
  mostrar('tela-camera');
}

export const telaAtual = () => pilha.at(-1);

// ---------- Carregando, aviso e bloqueio ----------
export function mostrarCarregando(texto) {
  $('#carregando-texto').textContent = texto;
  $('#carregando').hidden = false;
}
export function esconderCarregando() { $('#carregando').hidden = true; }

let temporizadorToast;
export function toast(texto, duracao = 3500) {
  const caixa = $('#toast');
  caixa.textContent = texto;
  caixa.hidden = false;
  clearTimeout(temporizadorToast);
  temporizadorToast = setTimeout(() => (caixa.hidden = true), duracao);
}

export function mostrarBloqueio() { $('#bloqueio').hidden = false; }
export function esconderBloqueio() { $('#bloqueio').hidden = true; }

export function avisoCamera(texto) {
  const aviso = $('#aviso-camera');
  aviso.textContent = texto || '';
  aviso.hidden = !texto;
}

// ---------- Utilidades ----------
const urlsAtivas = new Map(); // guarda as URLs de imagem para liberar a memória depois

function urlDaImagem(chave, blob) {
  if (urlsAtivas.has(chave)) URL.revokeObjectURL(urlsAtivas.get(chave));
  const url = URL.createObjectURL(blob);
  urlsAtivas.set(chave, url);
  return url;
}

const rotuloTipo = (tipo) => (tipo === 'planta' ? 'Planta / Flor' : 'Animal');

function textoConfianca(valor) {
  const pct = Math.round(valor * 100);
  return valor < CONFIG.CONFIANCA_BAIXA
    ? `${pct}% de confiança (resultado incerto)`
    : `${pct}% de confiança`;
}

function preencherResumo(seletorTexto, seletorLink, resumo) {
  $(seletorTexto).textContent = resumo?.texto || '';
  const link = $(seletorLink);
  link.hidden = !resumo?.link;
  if (resumo?.link) link.href = resumo.link;
}

// ---------- Tela de resultado ----------
export function mostrarResultado(r, blob) {
  $('#res-imagem').src = urlDaImagem('resultado', blob);
  $('#res-tipo').textContent = rotuloTipo(r.tipo);
  $('#res-nome').textContent = r.nome;
  $('#res-subtitulo').textContent = r.subtitulo || '';
  $('#res-confianca').textContent = r.reconhecido ? textoConfianca(r.confianca) : '';

  const lista = $('#res-alternativas ul');
  lista.innerHTML = '';
  (r.alternativas || []).forEach((alt) => {
    const item = document.createElement('li');
    item.textContent = `${alt.nome} — ${Math.round(alt.confianca * 100)}%`;
    lista.appendChild(item);
  });
  $('#res-alternativas').hidden = !r.alternativas?.length;
  $('#res-alternativas').open = false;

  preencherResumo('#res-resumo', '#res-link', r.resumo);
  $('#res-descricao').value = '';
  $('#btn-trocar-tipo').textContent =
    r.tipo === 'planta' ? 'Não é planta? Identificar como animal' : 'Não é animal? Identificar como planta';
}

// ---------- Tela de fotos salvas ----------
export function renderizarGrade(fotos, aoClicar) {
  const grade = $('#grade-fotos');
  grade.innerHTML = '';
  $('#salvas-vazio').hidden = fotos.length > 0;

  fotos.forEach((foto) => {
    const botao = document.createElement('button');
    botao.className = 'miniatura';
    const img = document.createElement('img');
    img.src = urlDaImagem(`mini-${foto.id}`, foto.imagem);
    img.alt = foto.nome;
    const legenda = document.createElement('span');
    legenda.textContent = foto.nome;
    botao.append(img, legenda);
    botao.addEventListener('click', () => aoClicar(foto.id));
    grade.appendChild(botao);
  });
}

// ---------- Tela de detalhe ----------
export function mostrarDetalhe(foto) {
  $('#det-imagem').src = urlDaImagem('detalhe', foto.imagem);
  $('#det-tipo').textContent = rotuloTipo(foto.tipo);
  $('#det-nome').textContent = foto.nome;
  $('#det-subtitulo').textContent = foto.subtitulo || '';
  $('#det-data').textContent = 'Salva em ' + new Date(foto.data).toLocaleString('pt-BR');
  preencherResumo('#det-resumo', '#det-link', foto.resumo ? { texto: foto.resumo, link: foto.link } : null);
  $('#det-descricao').value = foto.descricao || '';
}