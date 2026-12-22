// ===== Módulo de IA no aparelho (TensorFlow.js) =====
// - BlazeFace: detecta ROSTOS para bloquear a foto
// - COCO-SSD: acha onde há pessoas, para procurar rostos pequenos ou distantes
// - MobileNet: reconhece animais
// Mãos, braços ou pernas sem rosto aparecendo NÃO bloqueiam a foto.
// As bibliotecas tf, blazeface, cocoSsd e mobilenet vêm dos <script> no index.html.
import { CONFIG } from './config.js';
import { ULTIMA_CLASSE_ANIMAL, NOMES_ANIMAIS, GRUPOS } from './animais.js';

let modeloRosto = null;
let modeloPessoa = null;
let modeloImagem = null;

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

// Analisa a foto olhando SÓ para as classes de animais.
// 1. Soma as chances de cada grupo (ex.: todas as raças de cachorro = "Cachorro")
// 2. Escolhe o grupo mais provável
// 3. Dentro dele, lista as raças/espécies mais prováveis
// Assim, objetos (caixa, mesa...) nunca aparecem como resultado de animal.
export async function analisarAnimal(canvas) {
  const probabilidades = tf.tidy(() => tf.softmax(modeloImagem.infer(canvas, false)));
  const valores = await probabilidades.data();
  probabilidades.dispose();

  // Chance total de ser algum animal
  let probAnimal = 0;
  for (let i = 0; i <= ULTIMA_CLASSE_ANIMAL; i++) probAnimal += valores[i];

  // Chance de cada grupo
  const grupos = GRUPOS.map((grupo) => {
    const indices = grupo.faixas.flatMap(([de, ate]) =>
      Array.from({ length: ate - de + 1 }, (_, k) => de + k)
    );
    const confianca = indices.reduce((soma, i) => soma + valores[i], 0);
    return { ...grupo, indices, confianca };
  }).sort((a, b) => b.confianca - a.confianca);

  const melhorGrupo = grupos[0];

  // Raças/espécies mais prováveis dentro do grupo vencedor
  const especies = melhorGrupo.indices
    .map((i) => ({ nomeIngles: NOMES_ANIMAIS[i], confianca: valores[i] }))
    .sort((a, b) => b.confianca - a.confianca)
    .slice(0, 4);

  return {
    probAnimal,
    grupo: {
      nome: melhorGrupo.nome,
      artigo: melhorGrupo.artigo,
      rotulo: melhorGrupo.rotulo,
      rotuloComArtigo: melhorGrupo.rotuloComArtigo,
      confianca: melhorGrupo.confianca,
    },
    especies,
  };
}