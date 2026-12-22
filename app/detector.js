import { CONFIG } from './config.js';
import { ULTIMA_CLASSE_ANIMAL, NOMES_ANIMAIS, GRUPOS } from './animais.js';

// Categorias do modelo que indicam PLANTA (flores, frutas, legumes, vaso, cogumelos)
// Usadas no modo automático para não confundir uma rosa com um animal
const CLASSES_PLANTA = [
  738, 883,                                    // vaso de planta, vaso de flores
  936, 937, 938, 939, 940, 941, 942, 943, 944, 945, 946, 947, // legumes e verduras
  948, 949, 950, 951, 952, 953, 954, 955, 956, 957,           // frutas
  984, 985, 986, 987, 988, 989, 990, 991, 992, 993, 994, 995, 996, 997, 998, // flores, sementes, fungos
];

// Limites com valor padrão: se faltarem no config.js, o bloqueio de rostos continua funcionando
const LIMIAR_ROSTO = Number(CONFIG.LIMIAR_ROSTO) || 0.75;
const LIMIAR_PESSOA = Number(CONFIG.LIMIAR_PESSOA) || 0.4;

let modeloRosto = null;
let modeloPessoa = null;
let modeloImagem = null;

// Recortes menores que isso (em pixels) são pequenos demais para ter um rosto reconhecível
const TAMANHO_MINIMO_RECORTE = 40;

// Carrega os três modelos ao mesmo tempo
export async function carregarModelos() {
  [modeloRosto, modeloPessoa, modeloImagem] = await Promise.all([
    blazeface.load({ maxFaces: 10, scoreThreshold: LIMIAR_ROSTO }),
    cocoSsd.load({ base: 'lite_mobilenet_v2' }),
    mobilenet.load({ version: 2, alpha: 1.0 }),
  ]);
}

// Procura rostos numa imagem (canvas) e diz se achou algum confiável
async function achouRosto(imagem) {
  const rostos = await modeloRosto.estimateFaces(imagem, false);
  return rostos.some((r) => Number(r.probability?.[0] ?? r.probability) >= LIMIAR_ROSTO);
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
    (d) => d.class === 'person' && d.score >= LIMIAR_PESSOA
  );

  for (const pessoa of pessoas) {
    const [, , largura, altura] = pessoa.bbox;
    if (largura < TAMANHO_MINIMO_RECORTE || altura < TAMANHO_MINIMO_RECORTE) continue;
    if (await achouRosto(recortar(canvas, pessoa.bbox))) return true;
  }

  // Só mão, braço etc., sem rosto: a foto pode seguir
  return false;
}

// Lê as chances das 1000 categorias do modelo.
// ATENÇÃO: o MobileNet versão 2 já devolve chances prontas (que somam 1).
// Aplicar softmax de novo deixava tudo quase igual, e por isso o app sempre
// escolhia "cachorro" (o grupo com mais categorias). Aqui só aplicamos softmax
// quando a saída ainda não é uma lista de chances.
async function probabilidadesDaImagem(canvas) {
  const saida = modeloImagem.infer(canvas, false);
  const brutos = await saida.data();

  let soma = 0;
  let minimo = Infinity;
  for (const v of brutos) {
    soma += v;
    if (v < minimo) minimo = v;
  }
  const jaSaoChances = minimo >= 0 && Math.abs(soma - 1) < 0.05;

  if (jaSaoChances) {
    saida.dispose();
    return brutos;
  }
  const chances = tf.softmax(saida);
  const valores = await chances.data();
  saida.dispose();
  chances.dispose();
  return valores;
}

// Analisa a foto olhando SÓ para as classes de animais.
// 1. Soma as chances de cada grupo (ex.: todas as raças de cachorro = "Cachorro")
// 2. Escolhe o grupo mais provável
// 3. Dentro dele, lista as raças/espécies mais prováveis
// Assim, objetos (caixa, mesa...) nunca aparecem como resultado de animal.
export async function analisarAnimal(canvas) {
  const valores = await probabilidadesDaImagem(canvas);

  // Chance total de ser algum animal
  let probAnimal = 0;
  for (let i = 0; i <= ULTIMA_CLASSE_ANIMAL; i++) probAnimal += valores[i];

  // Chance de ser planta, flor ou fruto
  const probPlanta = CLASSES_PLANTA.reduce((soma, i) => soma + valores[i], 0);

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
    probPlanta,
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