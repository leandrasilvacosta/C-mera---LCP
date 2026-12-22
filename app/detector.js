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
// Versão deste arquivo (aparece no console do navegador para conferir se a atualização chegou)
export const VERSAO_DETECTOR = '8';
console.info('LCP detector versão', VERSAO_DETECTOR);

// Escolhe onde a IA faz as contas.
// A placa de vídeo (WebGL) de alguns celulares Android calcula com pouca precisão e
// devolve resultados errados (era o que fazia tudo virar "cachorro" e a cobra virar "pessoa").
// Por isso usamos o WebAssembly, que calcula no processador com precisão total e é rápido.
// Se o WebAssembly não estiver disponível, usamos o processador comum (CPU).
const CAMINHO_WASM = 'https://cdn.jsdelivr.net/npm/@tensorflow/tfjs-backend-wasm@4.22.0/dist/';

async function escolherMotor() {
  try {
    if (!tf.wasm) throw new Error('WebAssembly não carregou');
    tf.wasm.setWasmPaths(CAMINHO_WASM);
    const ok = await tf.setBackend('wasm');
    if (!ok) throw new Error('WebAssembly recusado');
  } catch (erro) {
    console.warn('LCP: usando CPU no lugar do WebAssembly.', erro);
    await tf.setBackend('cpu');
  }
  await tf.ready();
  console.info('LCP: IA calculando com', tf.getBackend());
}

export const motorEmUso = () => tf.getBackend();

export async function carregarModelos() {
  await escolherMotor();
  [modeloRosto, modeloPessoa, modeloImagem] = await Promise.all([
    blazeface.load({ maxFaces: 10, scoreThreshold: LIMIAR_ROSTO }),
    cocoSsd.load({ base: 'lite_mobilenet_v2' }),
    mobilenet.load({ version: 2, alpha: 1.0 }),
  ]);
}

// Procura rostos numa imagem e devolve a maior confiança encontrada (0 a 1)
async function maiorRosto(imagem) {
  const rostos = await modeloRosto.estimateFaces(imagem, false);
  return rostos.reduce((maior, r) => Math.max(maior, Number(r.probability?.[0] ?? r.probability) || 0), 0);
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

// Diz se há o ROSTO de uma PESSOA na foto.
// Para bloquear, as duas IAs precisam ter MUITA certeza:
//   - o COCO-SSD acha uma pessoa (65% ou mais), e
//   - o BlazeFace acha um rosto dentro dela (90% ou mais).
// Se a foto for claramente de um animal (probAnimal alto), a exigência sobe ainda mais.
// Retorna { bloquear, motivo } para o app poder mostrar o diagnóstico.
export async function temRosto(canvas, probAnimal = 0) {
  const ehAnimalClaro = probAnimal >= 0.5;
  const minimoPessoa = ehAnimalClaro ? 0.85 : 0.65;
  const minimoRosto = ehAnimalClaro ? 0.97 : 0.9;

  const pessoas = (await modeloPessoa.detect(canvas)).filter(
    (d) => d.class === 'person' && d.score >= minimoPessoa
  );
  if (!pessoas.length) return { bloquear: false, motivo: 'nenhuma pessoa' };

  for (const pessoa of pessoas) {
    const [, , largura, altura] = pessoa.bbox;
    if (largura < TAMANHO_MINIMO_RECORTE || altura < TAMANHO_MINIMO_RECORTE) continue;
    const rosto = await maiorRosto(recortar(canvas, pessoa.bbox));
    if (rosto >= minimoRosto) {
      return {
        bloquear: true,
        motivo: `pessoa ${Math.round(pessoa.score * 100)}% · rosto ${Math.round(rosto * 100)}%`,
      };
    }
  }
  return { bloquear: false, motivo: 'pessoa sem rosto' };
}

// Lê as chances das 1000 categorias do modelo, de forma segura:
// 1. Se a saída já for de chances (valores entre 0 e 1), só normaliza para somar 1.
//    Nunca aplica a conta duas vezes (era isso que deixava tudo "cachorro").
// 2. Se a saída for de pontuações (podem ser negativas), converte com softmax.
// 3. Se o resultado vier "achatado" (todas as categorias quase iguais), a placa
//    de vídeo do celular está calculando errado: troca para o processador (CPU)
//    e analisa de novo. A troca vale para o resto do uso do app.
async function lerChances(canvas) {
  const saida = modeloImagem.infer(canvas, false);
  const brutos = await saida.data();

  let minimo = Infinity;
  let maximo = -Infinity;
  let soma = 0;
  for (const v of brutos) {
    if (v < minimo) minimo = v;
    if (v > maximo) maximo = v;
    soma += v;
  }

  let valores;
  if (minimo >= 0 && maximo <= 1 && soma > 0) {
    valores = Float32Array.from(brutos, (v) => v / soma);
  } else {
    const chances = tf.softmax(saida);
    valores = await chances.data();
    chances.dispose();
  }
  saida.dispose();
  return valores;
}

const maiorValor = (lista) => lista.reduce((m, v) => (v > m ? v : m), 0);

async function probabilidadesDaImagem(canvas) {
  let valores = await lerChances(canvas);

  // Uma foto real sempre tem alguma categoria se destacando (acima de 3%).
  // Se vier tudo "achatado", tenta uma vez no processador comum.
  if (maiorValor(valores) < 0.03 && tf.getBackend() !== 'cpu') {
    console.warn('LCP: resultado achatado, trocando para CPU');
    await tf.setBackend('cpu');
    await tf.ready();
    valores = await lerChances(canvas);
  }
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