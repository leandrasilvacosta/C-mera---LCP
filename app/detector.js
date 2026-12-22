
import { CONFIG } from './config.js';

let modeloRosto = null;
let modeloPessoa = null;
let modeloImagem = null;

// No MobileNet (ImageNet), as classes 0 a 397 são todas de animais
const ULTIMA_CLASSE_ANIMAL = 397;

// Recortes menores que isso (em pixels) são pequenos demais para ter um rosto reconhecível
const TAMANHO_MINIMO_RECORTE = 40;

// Carrega os três modelos ao mesmo tempo
export async function carregarModelos() {
  [modeloRosto, modeloPessoa, modeloImagem] = await Promise.all([
    blazeface.load({ maxFaces: 10, scoreThreshold: CONFIG.LIMIAR_ROSTO }),
    cocoSsd.load({ base: 'lite_mobilenet_v2' }),
    mobilenet.load({ version: 2, alpha: 1.0 }),
  ]);
}

// Procura rostos numa imagem (canvas) e diz se achou algum confiável
async function achouRosto(imagem) {
  const rostos = await modeloRosto.estimateFaces(imagem, false);
  return rostos.some((r) => Number(r.probability?.[0] ?? r.probability) >= CONFIG.LIMIAR_ROSTO);
}

// Recorta um pedaço da foto, com uma margem em volta
function recortar(canvas, [x, y, largura, altura]) {
  const margem = 0.1;
  const x0 = Math.max(0, x - largura * margem);
  const y0 = Math.max(0, y - altura * margem);
  const x1 = Math.min(canvas.width, x + largura * (1 + margem));
  const y1 = Math.min(canvas.height, y + altura * (1 + margem));

  const recorte = document.createElement('canvas');
  recorte.width = Math.round(x1 - x0);
  recorte.height = Math.round(y1 - y0);
  recorte.getContext('2d').drawImage(canvas, x0, y0, recorte.width, recorte.height, 0, 0, recorte.width, recorte.height);
  return recorte;
}

// Retorna true se houver o ROSTO de alguém na foto
export async function temRosto(canvas) {
  // 1. Rostos grandes ou próximos: procura na foto inteira
  if (await achouRosto(canvas)) return true;

  // 2. Rostos pequenos ou distantes: procura dentro de cada pessoa encontrada
  const pessoas = (await modeloPessoa.detect(canvas)).filter(
    (d) => d.class === 'person' && d.score >= CONFIG.LIMIAR_PESSOA
  );

  for (const pessoa of pessoas) {
    const [, , largura, altura] = pessoa.bbox;
    if (largura < TAMANHO_MINIMO_RECORTE || altura < TAMANHO_MINIMO_RECORTE) continue;
    if (await achouRosto(recortar(canvas, pessoa.bbox))) return true;
  }

  // Só mão, braço etc., sem rosto: a foto pode seguir
  return false;
}

// Calcula a chance de ser animal e devolve as melhores sugestões
export async function analisarAnimal(canvas) {
  const sugestoes = await modeloImagem.classify(canvas, 3);

  // Soma as probabilidades de todas as classes de animais
  const probabilidades = tf.tidy(() => tf.softmax(modeloImagem.infer(canvas, false)));
  const valores = await probabilidades.data();
  probabilidades.dispose();

  let probAnimal = 0;
  for (let i = 0; i <= ULTIMA_CLASSE_ANIMAL; i++) probAnimal += valores[i];

  return {
    probAnimal,
    sugestoes: sugestoes.map((s) => ({
      nomeIngles: s.className.split(',')[0].trim(),
      confianca: s.probability,
    })),
  };
}