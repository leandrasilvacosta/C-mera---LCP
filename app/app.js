
// Liga a interface aos módulos de câmera, IA, APIs e armazenamento.
import { CONFIG } from './config.js';
import * as camera from './camera.js';
import * as detector from './detector.js';
import { identificarPlanta } from './plantnet.js';
import { infoPlanta, infoAnimal } from './wikipedia.js';
import * as banco from './storage.js';
import * as ui from './interface.js';

const { $ } = ui;
const video = $('#video');

const estado = {
  modo: 'auto',          // auto | planta | animal
  modelosProntos: false,
  canvasAtual: null,
  blobAtual: null,
  resultadoAtual: null,
  idDetalhe: null,
};

// ---------- Câmera e permissão ----------
function mostrarPainelPermissao(bloqueada) {
  $('#permissao-bloqueada').hidden = !bloqueada;
  $('#btn-permitir').textContent = bloqueada ? 'Já liberei, tentar de novo' : 'Permitir câmera';
  $('#painel-permissao').hidden = false;
}

function esconderPainelPermissao() {
  $('#painel-permissao').hidden = true;
}

// Consulta se a câmera está liberada, bloqueada ou ainda não foi pedida
async function estadoPermissao() {
  try {
    const status = await navigator.permissions.query({ name: 'camera' });
    // Se a pessoa liberar nas configurações, a câmera abre sozinha
    status.onchange = () => {
      if (status.state === 'granted' && ui.telaAtual() === 'tela-camera') ligarCamera();
    };
    return status.state; // 'granted' | 'prompt' | 'denied'
  } catch {
    return 'prompt'; // navegadores que não informam o estado (ex.: Safari)
  }
}

async function ligarCamera() {
  try {
    await camera.iniciarCamera(video);
    esconderPainelPermissao();
    ui.avisoCamera('');
  } catch (erro) {
    console.error(erro);
    if (erro.name === 'NotAllowedError') {
      mostrarPainelPermissao((await estadoPermissao()) === 'denied');
    } else {
      ui.avisoCamera(erro.message || 'Não foi possível abrir a câmera.');
    }
  }
}

// Ao abrir o app: pede a câmera na hora (o navegador mostra o pedido de permissão)
async function abrirCamera() {
  if ((await estadoPermissao()) === 'denied') {
    mostrarPainelPermissao(true);
    return;
  }
  await ligarCamera();
}
// Liga a câmera só quando a tela da câmera está visível
ui.aoTrocarTela((id) => {
  if (id === 'tela-camera') abrirCamera();
  else camera.pararCamera(video);
});

// ---------- Fluxo da fotografia ----------
// 1. Verifica pessoa  2. Decide planta ou animal  3. Identifica  4. Mostra resultado
async function processarFoto(canvas) {
  if (!estado.modelosProntos) {
    ui.toast('Aguarde, o LCP ainda está carregando.');
    return;
  }

  ui.mostrarCarregando('Verificando a foto...');
  try {
    if (await detector.temRosto(canvas)) {
      ui.esconderCarregando();
      ui.mostrarBloqueio(); // foto descartada: não é enviada nem salva
      return;
    }

    estado.canvasAtual = canvas;
    estado.blobAtual = await camera.canvasParaBlob(canvas);

    let tipo = estado.modo;
    let analise = null;
    if (tipo === 'auto') {
      ui.mostrarCarregando('Analisando a foto...');
      analise = await detector.analisarAnimal(canvas);
      tipo = analise.probAnimal >= CONFIG.LIMIAR_ANIMAL ? 'animal' : 'planta';
    }
    await identificar(tipo, analise);
  } catch (erro) {
    console.error(erro);
    ui.toast(erro.message || 'Algo deu errado. Tente novamente.');
  } finally {
    ui.esconderCarregando();
  }
}

async function identificar(tipo, analise = null) {
  ui.mostrarCarregando(tipo === 'planta' ? 'Identificando a planta...' : 'Identificando o animal...');
  try {
    let resultado;
    if (tipo === 'planta') {
      const lista = await identificarPlanta(estado.blobAtual);
      resultado = montarResultadoPlanta(lista);
      if (resultado.reconhecido) {
        ui.mostrarCarregando('Buscando descrição...');
        resultado.resumo = await infoPlanta(resultado.nomeCientifico, resultado.todosNomes);
        // Sem nome popular do Pl@ntNet: usa o título do artigo em português
        if (resultado.resumo && resultado.nome === resultado.nomeCientifico) {
          resultado.nome = resultado.resumo.titulo;
        }
            }
    } else {
      analise = analise || (await detector.analisarAnimal(estado.canvasAtual));
      resultado = montarResultadoAnimal(analise);
      if (resultado.reconhecido) {
        ui.mostrarCarregando('Buscando descrição...');
        resultado.resumo = await infoAnimal(resultado.nomeIngles, resultado.artigoGrupo);
        // Nome em português da raça/espécie, só quando ela é bem clara
        if (resultado.resumo && resultado.nomeComEspecie && !resultado.resumo.doGrupo) {
          resultado.nome = resultado.resumo.titulo;
        }      }
    }

    estado.resultadoAtual = resultado;
    ui.mostrarResultado(resultado, estado.blobAtual);
    ui.irPara('tela-resultado');
  } catch (erro) {
    console.error(erro);
    ui.toast(erro.message || 'Não foi possível identificar.');
  } finally {
    ui.esconderCarregando();
  }
}

function montarResultadoPlanta(lista) {
  if (!lista.length) {
    return {
      tipo: 'planta',
      reconhecido: false,
      nome: 'Não foi possível identificar',
      subtitulo: 'Aproxime da folha ou da flor, com boa luz, e tente de novo.',
    };
  }
  const nomeDe = (p) => p.nomesPopulares[0] || p.nomeCientifico;
  const [melhor, ...outras] = lista;
  return {
    tipo: 'planta',
    reconhecido: true,
    nome: nomeDe(melhor),
    nomeCientifico: melhor.nomeCientifico,
    todosNomes: melhor.nomesPopulares,
    populares: melhor.nomesPopulares.slice(1, 5), // outros nomes, além do principal    subtitulo: [melhor.nomeCientifico, melhor.familia && `família ${melhor.familia}`].filter(Boolean).join(' · '),
    confianca: melhor.confianca,
    alternativas: outras.map((p) => ({ nome: nomeDe(p), confianca: p.confianca })),
  };
}

function montarResultadoAnimal(analise) {
  const { grupo, especies, probAnimal } = analise;

  if (!grupo || probAnimal < 0.3) {
    return {
      tipo: 'animal',
      reconhecido: false,
      nome: 'Não foi possível identificar',
      subtitulo: 'Tente enquadrar melhor o animal, com boa luz.',
    };
  }

  const [melhor] = especies;
  // Quanto da chance do grupo está na raça/espécie mais provável
  const parcela = melhor ? melhor.confianca / grupo.confianca : 0;
  const nomeComEspecie = parcela >= 0.5; // muito clara: mostra a raça/espécie como nome
  const usarArtigoDaEspecie = parcela >= 0.25; // razoável: usa o artigo dela na descrição

  return {
    tipo: 'animal',
    reconhecido: true,
    nome: nomeComEspecie ? melhor.nomeIngles : grupo.nome,
    nomeIngles: usarArtigoDaEspecie ? melhor.nomeIngles : '',
    nomeComEspecie,
    artigoGrupo: grupo.artigo,
    subtitulo: melhor
      ? `${grupo.nome} · ${grupo.rotulo} mais provável: ${melhor.nomeIngles}`
      : grupo.nome,
    confianca: grupo.confianca,
    alternativas: especies.slice(1).map((e) => ({
      nome: e.nomeIngles,
      confianca: e.confianca / grupo.confianca,
    })),
  };
}

function limparFotoAtual() {
  estado.canvasAtual = null;
  estado.blobAtual = null;
  estado.resultadoAtual = null;
}

// ---------- Salvar e fotos salvas ----------
async function salvarResultado() {
  const r = estado.resultadoAtual;
  if (!r || !estado.blobAtual) return;
  try {
    await banco.salvarFoto({
      data: new Date().toISOString(),
      tipo: r.tipo,
      nome: r.nome,
      subtitulo: r.subtitulo || '',
      confianca: r.confianca || 0,
      resumo: r.resumo?.texto || '',
      link: r.resumo?.link || '',
      populares: r.populares || [],
      extraRotulo: r.resumo?.extraRotulo || '',
      extraTexto: r.resumo?.extraTexto || '',      descricao: $('#res-descricao').value.trim(),
      imagem: estado.blobAtual,
    });
    ui.toast('Foto salva!');
    limparFotoAtual();
    ui.voltarParaCamera();
  } catch (erro) {
    console.error(erro);
    ui.toast('Não foi possível salvar a foto.');
  }
}

async function abrirSalvas() {
  const fotos = await banco.listarFotos();
  ui.renderizarGrade(fotos, abrirDetalhe);
}

async function abrirDetalhe(id) {
  const foto = await banco.obterFoto(id);
  if (!foto) return;
  estado.idDetalhe = id;
  ui.mostrarDetalhe(foto);
  ui.irPara('tela-detalhe');
}

// ---------- Eventos ----------
function registrarEventos() {
  // Botão de tirar foto
  $('#btn-capturar').addEventListener('click', () => {
    try {
      const canvas = camera.capturarFoto(video);
      $('#flash').classList.remove('disparar');
      void $('#flash').offsetWidth; // reinicia a animação
      $('#flash').classList.add('disparar');
      processarFoto(canvas);
    } catch (erro) {
      ui.toast(erro.message);
    }
  });

  // Foto escolhida da galeria (útil para testar no computador)
  $('#input-arquivo').addEventListener('change', async (evento) => {
    const arquivo = evento.target.files[0];
    evento.target.value = '';
    if (!arquivo) return;
    try {
      processarFoto(await camera.arquivoParaCanvas(arquivo));
    } catch {
      ui.toast('Não foi possível abrir essa imagem.');
    }
  });

  // Escolha do modo: automático, planta ou animal
  document.querySelectorAll('.modo').forEach((botao) => {
    botao.addEventListener('click', () => {
      estado.modo = botao.dataset.modo;
      document.querySelectorAll('.modo').forEach((b) => b.classList.toggle('ativo', b === botao));
    });
  });

  // Navegação
  $('#btn-config').addEventListener('click', () => ui.irPara('tela-config'));
  $('#btn-salvas').addEventListener('click', async () => {
    await abrirSalvas();
    ui.irPara('tela-salvas');
  });
  document.querySelectorAll('[data-ir]').forEach((botao) => {
    botao.addEventListener('click', async () => {
      if (botao.dataset.ir === 'tela-salvas') await abrirSalvas();
      ui.irPara(botao.dataset.ir);
    });
  });
  document.querySelectorAll('[data-acao="voltar"]').forEach((b) => b.addEventListener('click', ui.voltar));
  document.querySelectorAll('[data-acao="camera"]').forEach((b) =>
    b.addEventListener('click', () => {
      limparFotoAtual();
      ui.voltarParaCamera();
    })
  );

  // Tela de resultado
  $('#btn-salvar').addEventListener('click', salvarResultado);
  $('#btn-descartar').addEventListener('click', () => {
    limparFotoAtual();
    ui.voltarParaCamera();
  });
  $('#btn-trocar-tipo').addEventListener('click', () => {
    const novoTipo = estado.resultadoAtual?.tipo === 'planta' ? 'animal' : 'planta';
    identificar(novoTipo);
  });

  // Tela de detalhe
  $('#btn-atualizar').addEventListener('click', async () => {
    await banco.atualizarDescricao(estado.idDetalhe, $('#det-descricao').value.trim());
    ui.toast('Descrição salva!');
  });
  $('#btn-excluir').addEventListener('click', async () => {
    if (!confirm('Excluir esta foto?')) return;
    await banco.excluirFoto(estado.idDetalhe);
    await abrirSalvas();
    ui.voltar();
    ui.toast('Foto excluída.');
  });

  // Configurações
  $('#btn-apagar-tudo').addEventListener('click', async () => {
    if (!confirm('Apagar todas as fotos salvas? Isso não pode ser desfeito.')) return;
    await banco.apagarTudo();
    ui.toast('Todas as fotos foram apagadas.');
  });

  // Aviso de pessoa
  $('#btn-fechar-bloqueio').addEventListener('click', ui.esconderBloqueio);
    // Botão do painel de permissão
  $('#btn-permitir').addEventListener('click', ligarCamera);

  // Desliga a câmera quando o app vai para segundo plano
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) camera.pararCamera(video);
    else if (ui.telaAtual() === 'tela-camera') abrirCamera();
  });
}

function registrarServiceWorker() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('serviceWorker.js').catch((e) => console.warn('Service worker:', e));
  }
}

// ---------- Início ----------
async function iniciar() {
  registrarEventos();
  registrarServiceWorker();
  abrirCamera(); // abre direto na câmera

  ui.mostrarCarregando('Preparando o LCP...');
  try {
    await detector.carregarModelos();
    estado.modelosProntos = true;
    $('#btn-capturar').disabled = false;
  } catch (erro) {
    console.error(erro);
    ui.toast('Não foi possível carregar a IA. Verifique a internet e recarregue.', 6000);
  } finally {
    ui.esconderCarregando();
  }
}

iniciar();