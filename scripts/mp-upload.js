const fs = require('fs')
const path = require('path')
const { createRequire } = require('module')

const ROOT_DIR = path.resolve(__dirname, '..')
const PROJECT_PATH = path.resolve(ROOT_DIR, 'dist/build/mp-weixin')
const TEMP_DIR = path.resolve(ROOT_DIR, '.temp')
const MP_CI_DIR = path.resolve(ROOT_DIR, 'scripts/mp-ci')

const SETTING = {
  es6: true,
  es7: true,
  minify: true,
  autoPrefixWXSS: true,
  minifyWXML: true,
  minifyWXSS: true,
  minifyJS: true,
}

function requireEnv(name) {
  const value = process.env[name]
  if (!value) {
    throw new Error(`缺少环境变量 ${name}`)
  }
  return value
}

function resolveRobot() {
  const robot = parseInt(process.env.MP_ROBOT || '1', 10)
  if (!(robot >= 1 && robot <= 30)) {
    throw new Error('MP_ROBOT 取值范围为 1-30')
  }
  return robot
}

function loadMiniprogramCi() {
  try {
    return createRequire(path.join(MP_CI_DIR, 'package.json'))('miniprogram-ci')
  } catch (error) {
    throw new Error(`未安装 miniprogram-ci，请先执行: npm ci --prefix scripts/mp-ci\n${error.message}`)
  }
}

async function withRetry(fn, retries, delay) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn()
    } catch (error) {
      if (attempt >= retries) {
        throw error
      }
      console.warn(`第 ${attempt} 次失败，${delay / 1000} 秒后重试: ${error.message}`)
      await new Promise((resolve) => setTimeout(resolve, delay))
    }
  }
}

async function main() {
  const action = process.argv[2] || 'upload'
  if (action !== 'upload' && action !== 'preview') {
    throw new Error(`不支持的操作: ${action}，可选 upload / preview`)
  }
  if (!fs.existsSync(PROJECT_PATH)) {
    throw new Error(`构建产物不存在: ${PROJECT_PATH}\n请先执行: npm run build:mp-weixin`)
  }

  const appid = requireEnv('WEIXIN_APPID')
  const privateKey = Buffer.from(requireEnv('WEIXIN_PRIVATE_KEY'), 'base64').toString('utf-8')
  const version = process.env.MP_VERSION || require(path.join(ROOT_DIR, 'package.json')).version
  const desc = process.env.MP_DESC || `v${version}`
  const robot = resolveRobot()

  fs.mkdirSync(TEMP_DIR, { recursive: true })
  const privateKeyPath = path.join(TEMP_DIR, 'private.key')
  fs.writeFileSync(privateKeyPath, privateKey, { mode: 0o600 })

  try {
    const ci = loadMiniprogramCi()
    const project = new ci.Project({
      appid,
      type: 'miniProgram',
      projectPath: PROJECT_PATH,
      privateKeyPath,
      ignores: ['node_modules/**/*'],
    })

    console.log(`操作: ${action}，版本: ${version}，描述: ${desc}，机器人: ${robot}`)

    if (action === 'upload') {
      await withRetry(
        () => ci.upload({ project, version, desc, robot, threads: 4, setting: SETTING }),
        3,
        5000,
      )
      console.log('微信小程序上传成功')
    } else {
      const qrcodeOutputDest = path.join(TEMP_DIR, 'preview-qrcode.png')
      await ci.preview({
        project,
        version,
        desc,
        robot,
        qrcodeFormat: 'image',
        qrcodeOutputDest,
        setting: SETTING,
      })
      console.log(`预览二维码已保存至: ${qrcodeOutputDest}`)
    }
  } finally {
    fs.rmSync(privateKeyPath, { force: true })
  }
}

main().then(
  () => process.exit(0),
  (error) => {
    console.error(error.message || error)
    process.exit(1)
  },
)
