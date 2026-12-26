import { useCallback, useRef, useState } from 'react'

// 长边最多 1536 像素，统一转成 JPEG，避免原图过大。
async function compressImage(file) {
  const dataUrl = await new Promise((res, rej) => {
    const fr = new FileReader()
    fr.onload = () => res(fr.result)
    fr.onerror = rej
    fr.readAsDataURL(file)
  })
  const img = await new Promise((res, rej) => {
    const im = new Image()
    im.onload = () => res(im)
    im.onerror = rej
    im.src = dataUrl
  })
  const maxDim = 1536
  const scale = Math.min(1, maxDim / Math.max(img.width, img.height))
  const w = Math.max(1, Math.round(img.width * scale))
  const h = Math.max(1, Math.round(img.height * scale))
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  canvas.getContext('2d').drawImage(img, 0, 0, w, h)
  const out = canvas.toDataURL('image/jpeg', 0.85)
  return { mimeType: 'image/jpeg', data: out.split(',')[1], preview: out }
}

function imageProblem(file) {
  if (!file.type.startsWith('image/')) return '请选择图片文件。'
  if (file.size > 12 * 1024 * 1024) return '请选择不超过 12 MB 的图片。'
  return ''
}

export function useQuestionImage(setError) {
  const sequence = useRef(0)
  const [image, setImage] = useState(null)
  const [reading, setReading] = useState(false)

  const remove = () => {
    sequence.current += 1
    setReading(false)
    setImage(null)
  }

  const pick = useCallback(async (event) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    const current = ++sequence.current
    setImage(null)
    const problem = imageProblem(file)
    setError(problem)
    setReading(!problem)
    if (problem) return
    try {
      const result = await compressImage(file)
      if (current === sequence.current) setImage(result)
    } catch {
      if (current === sequence.current) setError('图片未能打开，请重新选择。')
    } finally {
      if (current === sequence.current) setReading(false)
    }
  }, [setError])

  return { reading, image, pick, remove, restore: setImage }
}
