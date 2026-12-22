import {
  collection,
  doc,
  getDoc,
  getDocs,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  writeBatch,
} from 'firebase/firestore'
import { db } from '../firebase'
import type { VehiclePhoto } from '../types'
import { mensagemErroFirebase } from './firebaseErrors'

const MAX_FOTOS_POR_VEICULO = 12
const MAX_FOTO_CARACTERES = 900_000
const MAX_THUMB_CARACTERES = 80_000

function firestore() {
  if (!db) throw new Error('O Firebase não está configurado.')
  return db
}

function mensagemErro(error: unknown) {
  return mensagemErroFirebase(error)
}

async function comErro<T>(contexto: string, operation: () => Promise<T>) {
  try {
    return await operation()
  } catch (error) {
    throw new Error(`${contexto}: ${mensagemErro(error)}`, { cause: error })
  }
}

function validarThumb(thumb: string) {
  if (!thumb.startsWith('data:image/webp;')) {
    throw new Error('A miniatura não foi gerada em WebP.')
  }
  if (thumb.length > MAX_THUMB_CARACTERES) {
    throw new Error('A miniatura excede o limite de 80.000 caracteres.')
  }
}

export async function comprimirImagem(
  file: File,
  maxLado: number,
  qualidade: number,
): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new Error('Selecione um arquivo de imagem.')
  }
  if (!Number.isFinite(maxLado) || maxLado <= 0) {
    throw new Error('O tamanho máximo da imagem é inválido.')
  }
  if (!Number.isFinite(qualidade) || qualidade <= 0 || qualidade > 1) {
    throw new Error('A qualidade deve estar entre 0 e 1.')
  }

  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(file)
  } catch (error) {
    throw new Error('Não foi possível abrir a imagem. Verifique se o arquivo é válido e compatível.', { cause: error })
  }

  try {
    const scale = Math.min(1, maxLado / Math.max(bitmap.width, bitmap.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(bitmap.width * scale))
    canvas.height = Math.max(1, Math.round(bitmap.height * scale))
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Não foi possível preparar a imagem no navegador.')

    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    const dataUrl = canvas.toDataURL('image/webp', qualidade)
    if (!dataUrl.startsWith('data:image/webp;')) {
      throw new Error('Este navegador não conseguiu exportar a imagem em WebP.')
    }
    return dataUrl
  } finally {
    bitmap.close()
  }
}

function fotosDoVeiculo(veiculoId: string) {
  return collection(firestore(), 'veiculos', veiculoId, 'fotos')
}

async function buscarFotos(veiculoId: string) {
  const snapshot = await getDocs(query(fotosDoVeiculo(veiculoId), orderBy('ordem', 'asc')))
  return snapshot.docs.map((item) => ({ id: item.id, ...item.data() } as VehiclePhoto))
}

async function gerarThumb(data: string) {
  try {
    const response = await fetch(data)
    const blob = await response.blob()
    const file = new File([blob], 'foto-veiculo.webp', { type: blob.type || 'image/webp' })
    const thumb = await comprimirImagem(file, 600, 0.6)
    validarThumb(thumb)
    return thumb
  } catch (error) {
    throw new Error('Não foi possível gerar a miniatura. Verifique o conteúdo da foto armazenada.', { cause: error })
  }

}

async function dimensoesImagem(data: string) {
  const response = await fetch(data)
  const blob = await response.blob()
  const bitmap = await createImageBitmap(blob)
  const dimensions = { width: bitmap.width, height: bitmap.height }
  bitmap.close()
  return dimensions
}

export async function adicionarFoto(veiculoId: string, file: File) {
  return comErro('Não foi possível adicionar a foto', async () => {
    const database = firestore()
    const sourceBitmap = await createImageBitmap(file)
    const sourceWidth = sourceBitmap.width
    const sourceHeight = sourceBitmap.height
    sourceBitmap.close()
    const data = await comprimirImagem(file, 1000, 0.7)
    if (data.length >= MAX_FOTO_CARACTERES) {
      throw new Error('A foto comprimida excede o limite de 900.000 caracteres.')
    }
    const thumb = await comprimirImagem(file, 600, 0.6)
    validarThumb(thumb)

    const veiculoRef = doc(database, 'veiculos', veiculoId)
    const fotosRef = collection(database, 'veiculos', veiculoId, 'fotos')
    const fotoRef = doc(fotosRef)
    const fotosExistentes = await buscarFotos(veiculoId)
    const maiorOrdem = fotosExistentes.reduce(
      (maior, foto) => Math.max(maior, Number(foto.ordem) || 0),
      -1,
    )

    await runTransaction(database, async (transaction) => {
      const veiculo = await transaction.get(veiculoRef)
      if (!veiculo.exists()) throw new Error('O veículo não foi encontrado.')

      const countSalvo = Number(veiculo.data().fotosCount)
      const fotosCount = Math.max(Number.isInteger(countSalvo) ? countSalvo : 0, fotosExistentes.length)
      if (fotosCount >= MAX_FOTOS_POR_VEICULO) {
        throw new Error('Cada veículo pode ter no máximo 12 fotos.')
      }

      const ordem = Math.max(maiorOrdem + 1, fotosCount)
      const capa = fotosCount === 0 || !fotosExistentes.some((foto) => foto.capa)

      transaction.set(fotoRef, {
        data,
        width: sourceWidth,
        height: sourceHeight,
        ordem,
        capa,
        criadoEm: serverTimestamp(),
      })
      transaction.update(veiculoRef, {
        fotosCount: fotosCount + 1,
        updatedAt: serverTimestamp(),
        ...(capa ? { capaThumb: thumb, capaThumbWidth: sourceWidth, capaThumbHeight: sourceHeight } : {}),
      })
    })

    return fotoRef.id
  })
}

export async function listarFotos(veiculoId: string): Promise<VehiclePhoto[]> {
  return comErro('Não foi possível carregar as fotos', () => buscarFotos(veiculoId))
}

export async function definirCapa(veiculoId: string, fotoId: string) {
  return comErro('Não foi possível definir a capa', async () => {
    const database = firestore()
    const fotos = await buscarFotos(veiculoId)
    const selecionada = fotos.find((foto) => foto.id === fotoId)
    if (!selecionada) throw new Error('A foto selecionada não foi encontrada.')

    const thumb = await gerarThumb(selecionada.data)
    const dimensions = selecionada.width && selecionada.height
      ? { width: selecionada.width, height: selecionada.height }
      : await dimensoesImagem(selecionada.data)
    const batch = writeBatch(database)
    for (const foto of fotos) {
      const fotoDimensions = foto.width && foto.height ? null : await dimensoesImagem(foto.data)
      batch.update(doc(database, 'veiculos', veiculoId, 'fotos', foto.id), {
        capa: foto.id === fotoId,
        ...(fotoDimensions ? fotoDimensions : {}),
      })
    }
    batch.update(doc(database, 'veiculos', veiculoId), {
      capaThumb: thumb,
      capaThumbWidth: dimensions.width,
      capaThumbHeight: dimensions.height,
      updatedAt: serverTimestamp(),
    })
    await batch.commit()
  })
}

export async function reordenarFotos(veiculoId: string, idsEmOrdem: string[]) {
  return comErro('Não foi possível reordenar as fotos', async () => {
    const database = firestore()
    const fotos = await buscarFotos(veiculoId)
    const idsAtuais = new Set(fotos.map((foto) => foto.id))
    if (
      idsEmOrdem.length !== fotos.length
      || new Set(idsEmOrdem).size !== idsEmOrdem.length
      || idsEmOrdem.some((id) => !idsAtuais.has(id))
    ) {
      throw new Error('A lista deve conter cada foto do veículo uma única vez.')
    }

    const batch = writeBatch(database)
    idsEmOrdem.forEach((fotoId, ordem) => {
      batch.update(doc(database, 'veiculos', veiculoId, 'fotos', fotoId), { ordem })
    })
    batch.update(doc(database, 'veiculos', veiculoId), { updatedAt: serverTimestamp() })
    await batch.commit()
  })
}

export async function excluirFoto(veiculoId: string, fotoId: string) {
  return comErro('Não foi possível excluir a foto', async () => {
    const database = firestore()
    const fotos = await buscarFotos(veiculoId)
    const selecionada = fotos.find((foto) => foto.id === fotoId)
    if (!selecionada) throw new Error('A foto selecionada não foi encontrada.')

    const restantes = fotos.filter((foto) => foto.id !== fotoId)
    const capaAtual = fotos.find((foto) => foto.capa) ?? fotos[0]
    const novaCapa = capaAtual?.id === fotoId ? restantes[0] : capaAtual
    const thumb = novaCapa && novaCapa.id !== capaAtual?.id
      ? await gerarThumb(novaCapa.data)
      : undefined
    const batch = writeBatch(database)

    batch.delete(doc(database, 'veiculos', veiculoId, 'fotos', fotoId))
    for (const foto of restantes) {
      batch.update(doc(database, 'veiculos', veiculoId, 'fotos', foto.id), {
        capa: foto.id === novaCapa?.id,
      })
    }

    batch.update(doc(database, 'veiculos', veiculoId), {
      fotosCount: restantes.length,
      updatedAt: serverTimestamp(),
      ...(thumb !== undefined ? { capaThumb: thumb } : {}),
      ...(restantes.length === 0 ? { capaThumb: '' } : {}),
    })
    await batch.commit()
  })
}

export async function excluirTodasFotos(veiculoId: string) {
  return comErro('Não foi possível excluir as fotos do veículo', async () => {
    const database = firestore()
    const veiculoRef = doc(database, 'veiculos', veiculoId)
    const veiculo = await getDoc(veiculoRef)
    if (!veiculo.exists()) throw new Error('O veículo não foi encontrado.')

    const fotos = await getDocs(fotosDoVeiculo(veiculoId))
    const batch = writeBatch(database)
    fotos.docs.forEach((foto) => batch.delete(foto.ref))
    batch.update(veiculoRef, {
      fotosCount: 0,
      capaThumb: '',
      updatedAt: serverTimestamp(),
    })
    await batch.commit()
  })
}
