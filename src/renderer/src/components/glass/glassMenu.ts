import { useLayoutEffect, useState } from 'react'

/*
 * ============================================================ 右键菜单几何
 *
 * 为什么菜单需要一份显式几何：库的 top/left 是**中心点**语义（见 GlassSurface 的
 * 说明），而菜单的锚点是鼠标位置——要放的却是菜单的**左上角**。两者相差半个尺寸，
 * 而尺寸由内容决定、渲染前拿不到。
 *
 * 与其渲染后测量再回填（多一帧、且会闪），不如把尺寸算出来：
 * 菜单高度 = 行数 × 行高 + 2 × 内边距。
 *
 * ---------- 行高必须从 CSS 读，不能写成常量 ----------
 *
 * 第一版把行高定成 34px 常量，探针立刻量出偏差：移动端媒体查询里有
 * `.context-item { min-height: 48px }`（为了触摸目标），`min-height` 大于
 * `height` 时直接胜出——**菜单行高是按断点变化的**：
 *   桌面 34px ／ 手机 48px
 * 于是菜单顶部偏了 49px（= 48 − 34 的累积误差）。
 *
 * 修法不是"在 TS 里也写一份 48"，那会变成同一个数字的第二处定义。
 * 改为：CSS 用 `--gs-menu-row` 定义行高（各断点各写一次），
 * 组件在 layout effect 里读回同一个变量（layout effect 早于绘制，
 * 因此不会出现先错位再纠正的闪动）。CSS 是唯一来源。
 */

/** 读不到变量时的兜底，同时也是文档里"桌面档"的数值。不应与实际 CSS 分叉。 */
export const MENU_ROW_FALLBACK = 34
/** 玻璃体内边距（四边相同） */
export const MENU_PAD = 6
/** 菜单外宽。各断点一致，故不需要读 CSS */
export const MENU_WIDTH = 176
/** 菜单与屏幕边缘之间至少留出的空隙（硬约束的余量） */
export const MENU_MARGIN = 8

/**
 * 把某个轴上"玻璃体中心点"的位置写成一个**结构上不可能越界**的 CSS 表达式。
 *
 * ---------- 为什么不在 TS 里算好数字 ----------
 *
 * 菜单的包含块是定位层 `.gs-layer`（`absolute; inset:0`），也就是**初始包含块＝视口**；
 * 而 `%` 在 top/left 上分别按包含块的高 / 宽解析。所以 `100%` 字面上就是视口的那条边 ——
 * 拿它当上下限，无论视口多小、指针多靠边，玻璃盒都出不去。
 *
 * 换成 TS 读 `innerWidth/innerHeight` 算数字有三个代价：
 * ① 同一个"视口尺寸"出现第二处定义（与 CSS 分叉）；② 手机浏览器里 `innerWidth`
 * 给的是**布局视口**，而这条表达式跟随的是它自己所在的包含块，天然一致；
 * ③ 测量式做法要在渲染后再纠正，必然多一帧（"先错位再纠正"的闪动）。
 *
 * 次序写成 `max(下限, min(目标, 上限))`：当视口比玻璃盒还小时，
 * 结果是"贴左边 / 贴上边"，玻璃盒宁可溢出也**不会**被挤到负坐标上消失。
 *
 * @param target 该轴上的目标中心位置（任意 CSS 长度表达式的字符串）
 * @param half   玻璃体在该轴上的半尺寸
 * @param margin 与边缘的最小间隙
 */
export function clampMenuCenter(target: string, half: number, margin = MENU_MARGIN): string {
  const lo = `${(half + margin).toFixed(1)}px`
  const hi = `calc(100% - ${(half + margin).toFixed(1)}px)`
  return `max(${lo}, min(${target}, ${hi}))`
}

/**
 * 读回当前断点下的菜单行高。
 *
 * 用 window resize 而不是 matchMedia 监听：后者需要在 TS 里再写一遍断点像素值，
 * 又变成两处定义；resize 触发时重读计算值即可。
 */
interface Viewport { width: number; height: number }

export function useMenuMetrics(): { rowHeight: number; viewport: Viewport } {
  const [metrics, setMetrics] = useState(() => ({ rowHeight: MENU_ROW_FALLBACK, viewport: readViewport() }))

  useLayoutEffect(() => {
    const read = (): void => {
      const raw = getComputedStyle(document.documentElement)
        .getPropertyValue('--gs-menu-row')
        .trim()
      const n = Number.parseFloat(raw)
      setMetrics({ rowHeight: Number.isFinite(n) && n > 0 ? n : MENU_ROW_FALLBACK, viewport: readViewport() })
    }
    read()
    window.addEventListener('resize', read)
    return () => window.removeEventListener('resize', read)
  }, [])

  return metrics
}

function readViewport(): Viewport {
  return { width: document.documentElement.clientWidth, height: document.documentElement.clientHeight }
}

export interface MenuGeometry {
  center: { top: string; left: string }
  contentWidth: string
  contentMaxHeight?: number
  padding: string
  origin: { x: number; y: number }
}

/**
 * 由「鼠标位置 + 行数 + 行高」推出玻璃体的中心点与内容宽。
 *
 * 两个轴都过 `clampMenuCenter`：菜单是**指针跟随**的，指针完全可能落在屏幕右下角，
 * 而菜单尺寸与指针位置无关 —— 不钳制就一定有越界（实测：锚点 (259,767) 的 3 项菜单
 * 右边界 435 > 视口宽 402、下边界 875 > 视口高 874）。
 * 钳制放在这里而不是调用点：三处菜单都从这个函数拿几何，改一处即全部生效。
 *
 * 先判断轴上的展开方向，再由 CSS 钳制最终位置，覆盖极窄屏和安全区的布局差异。
 */
export function menuGeometry(x: number, y: number, rows: number, rowH: number, viewport: Viewport): MenuGeometry {
  const { width, height } = fitMenu(rows, rowH, viewport)
  const opensLeft = x + width + MENU_MARGIN > viewport.width
  const opensUp = y + height + MENU_MARGIN > viewport.height
  return atCorner(x, y, width, height, opensLeft, opensUp)
}

export function submenuGeometry(
  trigger: Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom'>,
  rows: number,
  rowHeight: number,
  viewport: Viewport
): MenuGeometry {
  const gap = 4
  const { width, height } = fitMenu(rows, rowHeight, viewport)
  const opensLeft = trigger.right + gap + width + MENU_MARGIN > viewport.width
  const opensUp = trigger.top + height + MENU_MARGIN > viewport.height
  return atCorner(opensLeft ? trigger.left - gap : trigger.right + gap,
    opensUp ? trigger.bottom : trigger.top, width, height, opensLeft, opensUp)
}

export function drawerMenuGeometry(rows: number, rowHeight: number): MenuGeometry {
  const half = (rows * rowHeight + MENU_PAD * 2) / 2
  return {
    center: {
      top: clampMenuCenter(`calc(100% - 12px - var(--mobile-nav-height) - env(safe-area-inset-bottom) - ${half}px)`, half),
      left: '50%'
    },
    contentWidth: `calc(100vw - ${24 + MENU_PAD * 2}px)`,
    padding: `${MENU_PAD}px`,
    origin: { x: 0.5, y: 1 }
  }
}

function fitMenu(rows: number, rowHeight: number, viewport: Viewport): Viewport {
  return {
    width: Math.max(2 * MENU_PAD + 1, Math.min(MENU_WIDTH, viewport.width - 2 * MENU_MARGIN)),
    height: Math.max(2 * MENU_PAD + 1, Math.min(rows * rowHeight + 2 * MENU_PAD, viewport.height - 2 * MENU_MARGIN))
  }
}

function atCorner(x: number, y: number, width: number, height: number, opensLeft: boolean, opensUp: boolean): MenuGeometry {
  const cx = x + (opensLeft ? -1 : 1) * width / 2
  const cy = y + (opensUp ? -1 : 1) * height / 2
  return {
    center: {
      top: clampMenuCenter(`${cy.toFixed(1)}px`, height / 2),
      left: clampMenuCenter(`${cx.toFixed(1)}px`, width / 2)
    },
    contentWidth: `${width - MENU_PAD * 2}px`,
    contentMaxHeight: height - MENU_PAD * 2,
    padding: `${MENU_PAD}px`,
    origin: { x: Number(opensLeft), y: Number(opensUp) }
  }
}
