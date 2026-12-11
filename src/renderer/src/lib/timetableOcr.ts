/// <reference types="vite/client" />
import { createWorker, OEM, PSM, type Worker } from 'tesseract.js'
import workerScript from 'tesseract.js/dist/worker.min.js?url'
import coreScript from 'tesseract.js-core/tesseract-core-lstm.wasm.js?url'
import chineseModel from '@tesseract.js-data/chi_sim/4.0.0_best_int/chi_sim.traineddata.gz?url'

const absoluteUrl = (path: string) => new URL(path, window.location.href).href

export async function createTimetableOcr(
  onLoad: (progress: number) => void,
  onRecognize: (progress: number) => void
) {
  const langPath = absoluteUrl('./timetable-ocr-models')
  const modelUrls = {
    [`${langPath}/chi_sim.traineddata.gz`]: absoluteUrl(chineseModel)
  }
  // Tesseract builds fixed language filenames. Resolve them to Vite's bundled assets in the worker.
  const bootstrap = `const modelUrls = ${JSON.stringify(modelUrls)};
    const fetchAsset = self.fetch.bind(self);
    self.fetch = (url, options) => fetchAsset(modelUrls[url] ?? url, options);
    importScripts(${JSON.stringify(absoluteUrl(workerScript))});`
  const workerPath = URL.createObjectURL(new Blob([bootstrap], { type: 'text/javascript' }))
  let worker: Worker | undefined

  try {
    const loaded = await new Promise<Worker>((resolve, reject) => {
      // The Chinese model can read Latin course suffixes. An additional
      // English model can replace whole Chinese words with Latin lookalikes.
      void createWorker('chi_sim', OEM.LSTM_ONLY, {
        workerPath,
        workerBlobURL: false,
        corePath: absoluteUrl(coreScript),
        langPath,
        cacheMethod: 'none',
        errorHandler: reject,
        logger: ({ status, progress }) => {
          switch (status) {
            case 'loading tesseract core': onLoad(progress * 0.2); break
            case 'initializing tesseract': onLoad(0.2 + progress * 0.2); break
            case 'loading language traineddata': onLoad(0.4 + progress * 0.4); break
            case 'initializing api': onLoad(0.8 + progress * 0.2); break
            case 'recognizing text': onRecognize(progress); break
          }
        }
      }).then(resolve, reject)
    })
    worker = loaded
    let pageMode = PSM.SINGLE_BLOCK
    await loaded.setParameters({ tessedit_pageseg_mode: pageMode })
    onLoad(1)
    return {
      async recognize(canvas: HTMLCanvasElement, layout: 'block' | 'line' = 'block'): Promise<string> {
        const mode = layout === 'line' ? PSM.SINGLE_LINE : PSM.SINGLE_BLOCK
        if (mode !== pageMode) {
          await loaded.setParameters({ tessedit_pageseg_mode: mode })
          pageMode = mode
        }
        const { data } = await loaded.recognize(canvas)
        return data.text
      },
      async terminate(): Promise<void> {
        await loaded.terminate()
      }
    }
  } catch (error) {
    await worker?.terminate()
    throw new Error('课程名识别引擎加载失败，请重试', { cause: error })
  } finally {
    URL.revokeObjectURL(workerPath)
  }
}
