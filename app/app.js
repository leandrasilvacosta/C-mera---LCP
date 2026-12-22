import * as camera from './camera.js';
import * as detector from './detector.js';
import { identificarPlanta } from './plantnet.js';
import { infoPlanta, infoAnimal, infoPorNomes } from './wikipedia.js';
import { identificarAnimalIA } from './animalIA.js';
import * as banco from './storage.js';
import * as ui from './interface.js';

const { $ } = ui;
const video = $('#video');

// ---------- Ajustes da identificação ----------
// Modo automático:
// - animal "certo": chance de animal alta e bem maior que a de planta → vai direto para animal
const LIMIAR_AUTO_ANIMAL_CERTO = 0.6;
// - planta encontrada pelo Pl@ntNet com pelo menos esta confiança → é planta
const LIMIAR_AUTO_PLANTA = 0.15;
// - Pl@ntNet não achou planta e há pelo menos esta chance de animal → é animal
const LIMIAR_RESGATE_ANIMAL = 0.2;
// Abaixo desta chance total de animal, o modo Animal diz que não identificou
const LIMIAR_MINIMO_ANIMAL = 0.15;

const estado = {
  modo: 'auto',          // auto | planta | animal
  modelosProntos: false,
  canvasAtual: null,
  blobAtual: null,
  resultadoAtual: null,
  analiseAnimal: null,   // guardada para não analisar a mesma foto duas vezes
  idDetalhe: null,
};

// Liga um evento só se o elemento existir na tela (evita erros de "null")
function aoClicar(seletor, funcao) {
  const elemento = $(seletor);
  if (elemento) elemento.addEventListener('click', funcao);
}

// ---------- Câmera e permissão ----------
function mostrarPainelPermissao(bloqueada) {
  const painel = $('#painel-permissao');
  if (!painel) {
    ui.avisoCamera('Permita o acesso à câmera nas configurações do celular. Você também pode escolher uma foto da galeria.');
    return;
  }
  const ajuda = $('#permissao-bloqueada');
  if (ajuda) ajuda.hidden = !bloqueada;
  const botao = $('#btn-permitir');
  if (botao) botao.textContent = bloqueada ? 'Já liberei, tentar de novo' : 'Permitir câmera';
  painel.hidden = false;
}

function esconderPainelPermissao() {
  const painel = $('#painel-permissao');
  if (painel) painel.hidden = true;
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

async function ligarCamera(evento) {
  const veioDoBotao = !!evento; // true quando a pessoa tocou em "Permitir câmera"
  try {
    await camera.iniciarCamera(video);
    esconderPainelPermissao();
    ui.avisoCamera('');
  } catch (erro) {
    console.error(erro);
    if (erro.name === 'NotAllowedError') {
      const bloqueada = (await estadoPermissao()) === 'denied';
      mostrarPainelPermissao(bloqueada || veioDoBotao);
      if (veioDoBotao) ui.toast('Não foi possível abrir a câmera. Siga os passos abaixo.');
    } else if (erro.name === 'NotReadableError') {
      ui.avisoCamera('A câmera está sendo usada por outro app. Feche-o e tente de novo.');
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

// ---------- Atualização automática ----------
let atualizacaoPendente = false;
let recarregando = false;

// Recarrega na hora se a pessoa estiver na câmera; senão, espera ela voltar para lá
function aplicarAtualizacao() {
  if (recarregando) return;
  if (ui.telaAtual() === 'tela-camera' && $('#carregando').hidden) {
    recarregando = true;
    window.location.reload();
  } else {
    atualizacaoPendente = true;
  }
}

function registrarServiceWorker() {
  if (!('serviceWorker' in navigator)) return;

  // Na primeira instalação não precisa recarregar
  const jaTinhaVersao = !!navigator.serviceWorker.controller;

  navigator.serviceWorker
    .register('serviceWorker.js')
    .then((registro) => {
      // Procura versão nova sempre que o app volta para a tela...
      document.addEventListener('visibilitychange', () => {
        if (!document.hidden) registro.update();
      });
      // ...e a cada 30 minutos com o app aberto
      setInterval(() => registro.update(), 30 * 60 * 1000);
    })
    .catch((e) => console.warn('Service worker:', e));

  // A versão nova assumiu: aplica a atualização
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (jaTinhaVersao) aplicarAtualizacao();
  });
}

// Liga a câmera só quando a tela da câmera está visível
ui.aoTrocarTela((id) => {
  if (id === 'tela-camera' && atualizacaoPendente) return aplicarAtualizacao();
  if (id === 'tela-camera') abrirCamera();
  else camera.pararCamera(video);
});

// ---------- Fluxo da fotografia ----------
// 1. Verifica rosto  2. Decide planta ou animal  3. Identifica  4. Mostra resultado
async function processarFoto(canvas) {
  if (!estado.modelosProntos) {
    ui.toast('Aguarde, o LCP ainda está carregando.');
    return;
  }

  ui.mostrarCarregando('Verificando a foto...');
  try {
    // Analisa uma vez só e guarda (serve para o bloqueio, o modo automático e o resgate)
    estado.analiseAnimal = await detector.analisarAnimal(canvas);

    const rosto = await detector.temRosto(canvas, estado.analiseAnimal.probAnimal);
    if (rosto.bloquear) {
      console.info('LCP: foto bloqueada por rosto:', rosto.motivo);
      ui.esconderCarregando();
      ui.mostrarBloqueio(); // foto descartada: não é enviada nem salva
      const detalhe = document.getElementById('bloqueio-detalhe');
      if (detalhe) detalhe.textContent = `(${rosto.motivo})`;
      return;
    }

    estado.canvasAtual = canvas;
    estado.blobAtual = await camera.canvasParaBlob(canvas);

    await identificar(estado.modo); // 'auto', 'planta' ou 'animal'
  } catch (erro) {
    console.error(erro);
    ui.toast(erro.message || 'Algo deu errado. Tente novamente.');
  } finally {
    ui.esconderCarregando();
  }
}

async function identificar(tipo) {
  ui.mostrarCarregando(
    tipo === 'planta' ? 'Identificando a planta...' : tipo === 'animal' ? 'Identificando o animal...' : 'Identificando...'
  );
  try {
    const resultado = tipo === 'auto' ? await resultadoAutomatico()
      : tipo === 'planta' ? await resultadoPlanta()
      : await resultadoAnimal();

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

// ---------- Modo automático ----------
// 1. Animal muito claro (e nada de planta na foto)? → animal
// 2. Senão, pergunta ao Pl@ntNet, que é especialista em plantas (flores, árvores, folhas...)
// 3. Pl@ntNet achou a planta? → planta
// 4. Não achou, mas há chance razoável de animal? → animal
async function resultadoAutomatico() {
  const { probAnimal, probPlanta } = estado.analiseAnimal;

  if (probAnimal >= LIMIAR_AUTO_ANIMAL_CERTO && probAnimal > probPlanta * 3) {
    return resultadoAnimal();
  }

  ui.mostrarCarregando('Verificando se é planta...');
  let planta = null;
  try {
    planta = await resultadoPlanta();
  } catch (erro) {
    // Sem internet ou erro no Pl@ntNet: se parece animal, segue como animal
    if (probAnimal >= LIMIAR_RESGATE_ANIMAL) return resultadoAnimal();
    throw erro;
  }

  if (planta.reconhecido && planta.confianca >= LIMIAR_AUTO_PLANTA) return planta;

  // Não é planta (ou é incerta): pergunta à IA de animais
  ui.mostrarCarregando('Não parece planta. Identificando o animal...');
  const animal = await resultadoAnimal();
  if (animal.reconhecido) return animal;

  return planta; // nem animal nem planta com segurança"
}

// ---------- Plantas ----------
async function resultadoPlanta() {
  const lista = await identificarPlanta(estado.blobAtual);
  const resultado = montarResultadoPlanta(lista);
  if (resultado.reconhecido) {
    ui.mostrarCarregando('Buscando descrição...');
    resultado.resumo = await infoPlanta(resultado.nomeCientifico, resultado.todosNomes);

    // Nome popular: primeiro o do Pl@ntNet; se não houver, o da Wikipédia em português
    const nomeWiki = resultado.resumo?.nomePopular;
    const semNomePopular = !resultado.todosNomes?.length;
    if (semNomePopular && nomeWiki && nomeWiki.toLowerCase() !== resultado.nomeCientifico.toLowerCase()) {
      resultado.nome = nomeWiki;
    }
  }
  return resultado;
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
  const generoDe = (p) => p.genero || p.nomeCientifico.split(' ')[0];

  // Soma as chances de cada gênero (ex.: vários tipos de hibisco = gênero Hibiscus)
  const somaPorGenero = {};
  for (const p of lista) {
    somaPorGenero[generoDe(p)] = (somaPorGenero[generoDe(p)] || 0) + p.confianca;
  }

  const [melhor, ...outras] = lista;
  const genero = generoDe(melhor);
  const confiancaGenero = somaPorGenero[genero];

  // Espécie em dúvida, mas o gênero é claro: mostra o gênero
  const usarGenero = melhor.confianca < 0.3 && confiancaGenero >= 0.3 && confiancaGenero > melhor.confianca * 1.3;

  if (usarGenero) {
    return {
      tipo: 'planta',
      reconhecido: true,
      nome: `Gênero ${genero}`,
      nomeCientifico: genero,
      todosNomes: [],
      populares: [],
      subtitulo: `Espécie mais provável: ${nomeDe(melhor)} (${melhor.nomeCientifico})`,
      confianca: confiancaGenero,
      alternativas: lista.slice(0, 4).map((p) => ({ nome: nomeDe(p), confianca: p.confianca })),
    };
  }

  return {
    tipo: 'planta',
    reconhecido: true,
    nome: nomeDe(melhor),
    nomeCientifico: melhor.nomeCientifico,
    todosNomes: melhor.nomesPopulares,
    populares: melhor.nomesPopulares.slice(1, 5),
    subtitulo: [melhor.nomeCientifico, melhor.familia && `família ${melhor.familia}`].filter(Boolean).join(' · '),
    confianca: melhor.confianca,
    alternativas: outras.slice(0, 3).map((p) => ({ nome: nomeDe(p), confianca: p.confianca })),
  };
}

// ---------- Animais ----------
// 1. Primeiro tenta a IA completa no servidor (conhece praticamente qualquer animal)
// 2. Sem internet, sem chave ou com erro: usa a IA do celular (cerca de 400 animais)
async function resultadoAnimal() {
  try {
    ui.mostrarCarregando('Identificando o animal...');
    const ia = await identificarAnimalIA(estado.blobAtual);
    if (!ia.e_animal || !ia.nome_popular) {
      return {
        tipo: 'animal',
        reconhecido: false,
        nome: 'Nenhum animal encontrado',
        subtitulo: 'Não encontrei um animal nesta foto. Tente enquadrar melhor, com boa luz.',
      };
    }
    return await montarResultadoAnimalIA(ia);
  } catch (erro) {
    console.warn('LCP: IA de animais indisponível, usando a IA do celular.', erro);
    const local = await resultadoAnimalLocal();
    // Mostra por que a IA completa não respondeu (ajuda a achar o problema)
    local.subtitulo = `${local.subtitulo || ''} · IA completa indisponível: ${erro.message}`;
    return local;
  }
}

const primeiraMaiuscula = (t) => (t ? t.charAt(0).toUpperCase() + t.slice(1) : t);

async function montarResultadoAnimalIA(ia) {
  const resultado = {
    tipo: 'animal',
    reconhecido: true,
    nome: primeiraMaiuscula(ia.nome_popular),
    populares: ia.outros_nomes || [],
    subtitulo: [ia.nome_cientifico, ia.grupo].filter(Boolean).join(' · '),
    confianca: ia.confianca,
    alternativas: (ia.outras_possibilidades || []).map((o) => ({
      nome: primeiraMaiuscula(o.nome_popular) + (o.nome_cientifico ? ` (${o.nome_cientifico})` : ''),
      confianca: o.confianca,
    })),
  };

  // Em dúvida: deixa claro que é uma aproximação
  if (ia.confianca < 0.4) {
    resultado.nome = `Parece com: ${resultado.nome}`;
    resultado.subtitulo = `Não reconheci com certeza · ${resultado.subtitulo}`;
  }

  // Descrição da Wikipédia, buscando pelo nome científico e pelos nomes populares
  ui.mostrarCarregando('Buscando descrição...');
  resultado.resumo = await infoPorNomes(
    [ia.nome_cientifico, ia.nome_popular, ...(ia.outros_nomes || [])],
    'animal'
  );
  return resultado;
}

// Plano B: IA do próprio celular
async function resultadoAnimalLocal() {
  const analise = estado.analiseAnimal || (await detector.analisarAnimal(estado.canvasAtual));
  estado.analiseAnimal = analise;

  const resultado = montarResultadoAnimal(analise);
  if (!resultado.reconhecido) return resultado;

  ui.mostrarCarregando('Buscando descrição...');

  // 1. Tenta o artigo da raça/espécie (ex.: "Dobermann")
  let info = await infoAnimal(resultado.nomeIngles, null);
  // 2. Se não existir, usa o artigo do grupo (ex.: "Cão")
  if (!info) info = await infoAnimal('', resultado.artigoGrupo);

  if (info) {
    resultado.resumo = info;
    // Nome popular em português da raça/espécie (ex.: "Dobermann", "Leão", "Arara")
    if (!info.doGrupo && info.nomePopular) resultado.nome = info.nomePopular;
  }
  // Sem nome popular da raça/espécie: mostra o nome do grupo (ex.: "Cachorro"), nunca um nome em inglês sozinho
  if (resultado.nome === resultado.nomeIngles) {
    resultado.nome = `${resultado.nomeGrupo} (${resultado.nomeIngles})`;
  }
  // Em dúvida (o animal pode não estar na lista da IA do celular): avisa
  if (resultado.confianca < 0.4) {
    resultado.nome = `Parece com: ${resultado.nome}`;
    resultado.subtitulo = `Não reconheci com certeza · ${resultado.subtitulo}`;
  }
  return resultado;
}

function montarResultadoAnimal(analise) {
  const { grupo, especies, probAnimal } = analise;
  const [melhor] = especies || [];

  // Proteção: se nenhuma categoria se destaca, a IA está "chutando" (não mostra resultado errado)
  const semDestaque = !melhor || melhor.confianca < 0.05;

  if (!grupo || semDestaque || probAnimal < LIMIAR_MINIMO_ANIMAL) {
    return {
      tipo: 'animal',
      reconhecido: false,
      nome: 'Não foi possível identificar',
      // A linha de diagnóstico ajuda a descobrir o motivo, caso aconteça com um animal bem claro
      subtitulo: `Tente enquadrar melhor o animal, com boa luz. (Diagnóstico: v${detector.VERSAO_DETECTOR} · ${detector.motorEmUso()} · animal ${Math.round((probAnimal || 0) * 100)}% · destaque ${Math.round((melhor?.confianca || 0) * 100)}%)`,
    };
  }

  // Quanto da chance do grupo está na raça/espécie mais provável
  const parcela = melhor.confianca / grupo.confianca;
  const certeza = parcela >= 0.5 ? '' : ' provável';

  return {
    tipo: 'animal',
    reconhecido: true,
    // Sempre mostra a raça/espécie como nome (traduzida depois, se a Wikipédia tiver)
    nome: melhor.nomeIngles,
    nomeIngles: melhor.nomeIngles,
    artigoGrupo: grupo.artigo,
    nomeGrupo: grupo.nome,
    subtitulo: `${grupo.nome} · ${grupo.rotulo}${certeza} · em inglês: ${melhor.nomeIngles}`,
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
  estado.analiseAnimal = null;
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
      extraTexto: r.resumo?.extraTexto || '',
      descricao: ($('#res-descricao')?.value || '').trim(),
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
  aoClicar('#btn-capturar', () => {
    try {
      const canvas = camera.capturarFoto(video);
      const flash = $('#flash');
      if (flash) {
        flash.classList.remove('disparar');
        void flash.offsetWidth; // reinicia a animação
        flash.classList.add('disparar');
      }
      processarFoto(canvas);
    } catch (erro) {
      ui.toast(erro.message);
    }
  });

  // Foto escolhida da galeria
  $('#input-arquivo')?.addEventListener('change', async (evento) => {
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
  aoClicar('#btn-config', () => ui.irPara('tela-config'));
  aoClicar('#btn-salvas', async () => {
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
  aoClicar('#btn-salvar', salvarResultado);
  aoClicar('#btn-descartar', () => {
    limparFotoAtual();
    ui.voltarParaCamera();
  });
  aoClicar('#btn-trocar-tipo', () => {
    const novoTipo = estado.resultadoAtual?.tipo === 'planta' ? 'animal' : 'planta';
    identificar(novoTipo);
  });

  // Tela de detalhe
  aoClicar('#btn-atualizar', async () => {
    await banco.atualizarDescricao(estado.idDetalhe, ($('#det-descricao')?.value || '').trim());
    ui.toast('Descrição salva!');
  });
  aoClicar('#btn-excluir', async () => {
    if (!confirm('Excluir esta foto?')) return;
    await banco.excluirFoto(estado.idDetalhe);
    await abrirSalvas();
    ui.voltar();
    ui.toast('Foto excluída.');
  });

  // Configurações
  aoClicar('#btn-apagar-tudo', async () => {
    if (!confirm('Apagar todas as fotos salvas? Isso não pode ser desfeito.')) return;
    await banco.apagarTudo();
    ui.toast('Todas as fotos foram apagadas.');
  });

  // Aviso de rosto e painel de permissão
  aoClicar('#btn-fechar-bloqueio', ui.esconderBloqueio);
  aoClicar('#btn-permitir', ligarCamera);

  // Desliga a câmera quando o app vai para segundo plano
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) camera.pararCamera(video);
    else if (ui.telaAtual() === 'tela-camera') abrirCamera();
  });
}

// ---------- Início ----------
async function iniciar() {
  registrarEventos();
  registrarServiceWorker();
  abrirCamera(); // abre direto na câmera

  ui.mostrarCarregando(`Preparando o LCP (versão ${detector.VERSAO_DETECTOR})...`);
  try {
    await detector.carregarModelos();
    estado.modelosProntos = true;
    const botao = $('#btn-capturar');
    if (botao) botao.disabled = false;
  } catch (erro) {
    console.error(erro);
    ui.toast('Não foi possível carregar a IA. Verifique a internet e recarregue.', 6000);
  } finally {
    ui.esconderCarregando();
  }
}

iniciar();