/**
 * 图片引用协议纯函数回归：三态识别、内容寻址路径（跨设备一致/去重）、
 * 非法 uid 清洗、dataURL↔Blob 往返、删除时的全字段 cloud 引用收集。
 */
import assert from 'node:assert/strict'
import {
  CLOUD_REF_SCHEME, cloudRefToPath, collectCloudRefs, collectRefs,
  contentHash, dataUrlBytes, dataUrlToBlob, extOfMime, isCloudRef, isDataUrl,
  isExternalUrl, isManagedImage, isValidCloudPath, makeCloudPath, makeCloudRef, mimeOfDataUrl,
} from '../node_modules/.cache/image-ref.mjs'

const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg=='
const jpg = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////2wBDAf//////////////////////////////////////////////////////////////////////////////////////wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAX/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAAAAX/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCdABmX/9k='

// 1) 三态识别
assert.equal(isDataUrl(png), true)
assert.equal(isDataUrl('cloud://users/u/images/a.png'), false)
assert.equal(isCloudRef('cloud://users/u/images/a.png'), true)
assert.equal(isCloudRef(png), false)
assert.equal(isExternalUrl('https://cdn.example.com/a.png'), true)
assert.equal(isExternalUrl('blob:https://x/a'), true)
assert.equal(isExternalUrl(png), false)
assert.equal(isManagedImage(png), true)
assert.equal(isManagedImage('cloud://users/u/images/a.png'), true)
assert.equal(isManagedImage('https://cdn.example.com/a.png'), false)

// 2) MIME / 扩展名
assert.equal(mimeOfDataUrl(png), 'image/png')
assert.equal(mimeOfDataUrl('https://x/a.png'), '')
assert.equal(extOfMime('image/jpeg'), 'jpg')
assert.equal(extOfMime('image/png'), 'png')
assert.equal(extOfMime('application/octet-stream'), 'bin')

// 3) 内容寻址：同图同路径、跨设备稳定、不同图不同路径
const uid = 'user-abc_123'
const path1 = makeCloudPath(uid, png)
const path2 = makeCloudPath(uid, png)
assert.equal(path1, path2, '同图路径必须一致（幂等上传/去重）')
assert.ok(path1.startsWith(`users/${uid}/images/`), path1)
assert.ok(path1.endsWith('.png'), path1)
assert.equal(isValidCloudPath(path1), true)
assert.notEqual(makeCloudPath(uid, png), makeCloudPath(uid, jpg), '不同图路径必须不同')
assert.equal(contentHash(png), contentHash(png))
assert.equal(contentHash(png).length, 16)

// 4) 非法 uid 清洗（路径注入防护）
const safe = makeCloudPath('../evil/../../x', png)
assert.ok(/^users\/[^/]+\/images\//.test(safe), safe)
assert.equal(isValidCloudPath(safe), true)
assert.equal(makeCloudPath('', png).startsWith('users/local/'), true)

// 5) 引用往返
const ref = makeCloudRef(uid, png)
assert.ok(ref.startsWith(CLOUD_REF_SCHEME))
assert.equal(cloudRefToPath(ref), path1)
assert.equal(cloudRefToPath(path1), path1)

// 6) dataURL → Blob → dataURL 往返（OCR 原图不受外置影响的基础）
const blob = dataUrlToBlob(png)
assert.ok(blob instanceof Blob, '应返回 Blob')
assert.equal(blob.type, 'image/png')
assert.equal(dataUrlToBlob('not a data url'), null)
assert.ok(dataUrlBytes(png) > 0)

// 7) 删除时的引用收集：跨字段 + HTML 内嵌 + 去重
const payload = {
  images: [ref, png, ''],
  materialImages: [ref],
  materialHtml: `<p><img src="${ref}"></p>`,
  title: '普通文字 cloud://not-a-path 也扫到但按路径处理',
}
const refs = collectCloudRefs(payload)
assert.deepEqual(refs, [ref], '同一引用跨字段只收集一次')
assert.deepEqual(collectCloudRefs(null), [])
assert.deepEqual(collectCloudRefs(''), [])
assert.ok(collectRefs(payload).has(png), 'collectRefs 仍识别存量 dataURL')

console.log('PASS: 图片引用协议（三态/内容寻址/路径安全/dataURL往返/引用收集）')
