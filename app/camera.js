// ===== Módulo da câmera: abrir, fechar e capturar fotos =====
import { CONFIG } from './config.js';

let fluxo = null;

// Abre a câmera traseira e liga no elemento <video>
export async function iniciarCamera(video) {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error('Este navegador não permite acesso à câmera. Abra o app por https ou localhost.');
  }
  if (fluxo) return; // 

  fluxo = await navigator.mediaDevices.getUserMedia({
    video: {
      facingMode: { ideal: 'environment' },
      width: { ideal: 1920 },
      height: { ideal: 1080 },
    },
    audio: false,
  });
  video.srcObject = fluxo;
  await video.play();
}

// Desliga a câmera 
export function pararCamera(video) {
  fluxo?.getTracks().forEach((faixa) => faixa.stop());
  fluxo = null;
  if (video) video.srcObject = null;
}

// Desenha a imagem num canvas, reduzindo se for muito grande
function canvasRedimensionado(fonte, largura, altura) {
  const escala = Math.min(1, CONFIG.LADO_MAXIMO_FOTO / Math.max(largura, altura));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(largura * escala);
  canvas.height = Math.round(altura * escala);
  canvas.getContext('2d').drawImage(fonte, 0, 0, canvas.width, canvas.height);
  return canvas;
}

// Tira a foto a partir do vídeo da câmera
export function capturarFoto(video) {
  if (!video.videoWidth) throw new Error('A câmera ainda não está pronta.');
  return canvasRedimensionado(video, video.videoWidth, video.videoHeight);
}

// Converte uma imagem escolhida da galeria em canvas
export async function arquivoParaCanvas(arquivo) {
  const bitmap = await createImageBitmap(arquivo);
  const canvas = canvasRedimensionado(bitmap, bitmap.width, bitmap.height);
  bitmap.close?.();
  return canvas;
}

// Converte o canvas em arquivo JPEG (Blob) para enviar e salvar
export function canvasParaBlob(canvas, qualidade = 0.85) {
  return new Promise((resolver, rejeitar) => {
    canvas.toBlob(
      (blob) => (blob ? resolver(blob) : rejeitar(new Error('Não foi possível gerar a imagem.'))),
      'image/jpeg',
      qualidade
    );
  });
}