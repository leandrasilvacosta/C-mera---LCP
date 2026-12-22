// ===== Página de instalação do LCP (PWA) =====
// Mostra o botão de instalar no Android, as instruções no iPhone
// e um QR Code quando a página é aberta no computador.

const $ = (seletor) => document.querySelector(seletor);

// ---------- Descobre onde a página está aberta ----------
const agente = navigator.userAgent;
const ehIPhone = /iphone|ipad|ipod/i.test(agente) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const ehAndroid = /android/i.test(agente);
const ehCelular = ehIPhone || ehAndroid || /mobile/i.test(agente);
const jaInstalado = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

let eventoInstalacao = null; // guardado pelo navegador quando o app pode ser instalado

// ---------- Mostrar e esconder blocos ----------
function mostrar(id) { $(id).hidden = false; }
function esconder(id) { $(id).hidden = true; }

function mostrarInstrucoes() {
  if (ehIPhone) mostrar('#instrucoes-iphone');
  else mostrar('#instrucoes-android');
}

function mostrarSucesso() {
  esconder('#bloco-botao');
  esconder('#instrucoes-iphone');
  esconder('#instrucoes-android');
  mostrar('#bloco-sucesso');
}

// ---------- QR Code para quem abre no computador ----------
function gerarQrCode() {
  if (typeof qrcode === 'undefined') return; // biblioteca não carregou
  const endereco = new URL('instalar.html', window.location.href).href;
  const codigo = qrcode(0, 'M');
  codigo.addData(endereco);
  codigo.make();
  $('#qrcode').innerHTML = codigo.createSvgTag({ cellSize: 5, margin: 2, scalable: true });
}

// ---------- Eventos de instalação ----------
// O Chrome/Edge/Samsung avisam quando o app pode ser instalado
window.addEventListener('beforeinstallprompt', (evento) => {
  evento.preventDefault();
  eventoInstalacao = evento;
});

// Instalação concluída
window.addEventListener('appinstalled', () => {
  eventoInstalacao = null;
  mostrarSucesso();
});

// Clique no botão "Baixar no meu celular"
$('#btn-instalar').addEventListener('click', async () => {
  if (eventoInstalacao) {
    eventoInstalacao.prompt();
    const { outcome } = await eventoInstalacao.userChoice;
    eventoInstalacao = null;
    if (outcome === 'accepted') mostrarSucesso();
    return;
  }
  // iPhone ou navegador sem instalação automática: mostra o passo a passo
  mostrarInstrucoes();
});

// ---------- Início ----------
function iniciar() {
  // O service worker é obrigatório para o app poder ser instalado
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('serviceWorker.js').catch((e) => console.warn('Service worker:', e));
  }

  if (jaInstalado) {
    esconder('#bloco-botao');
    mostrar('#bloco-instalado');
    return;
  }

  if (!ehCelular) {
    mostrar('#bloco-computador');
    gerarQrCode();
  }

  // No iPhone não existe instalação automática: já mostra as instruções
  if (ehIPhone) mostrarInstrucoes();
}

iniciar();