import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { z } from 'zod'
import { Ajv2020 } from 'ajv/dist/2020.js'
import { controlSchema, serverFrameSchema, reportSchema } from '../server/schema.ts'
import { assessmentEventSchema } from '../shared/events.ts'
import { exampleTrace } from '../shared/policy.ts'

const read = async (relative: string) =>
  JSON.parse(await readFile(new URL('../contracts/' + relative, import.meta.url), 'utf8'))

test('checked-in socket schemas and OpenAPI report match runtime validation', async () => {
  const spec = await read('openapi.json')
  assert.equal(spec.openapi, '3.1.0')
  assert.equal(spec.servers[0].url, '/api/v1')
  const { $schema, ...report } = z.toJSONSchema(reportSchema)
  assert.deepEqual(spec.components.schemas.Session, report)
  assert.deepEqual(await read('observation.schema.json'), z.toJSONSchema(assessmentEventSchema))
  assert.deepEqual(await read('server-frame.schema.json'), z.toJSONSchema(serverFrameSchema))
  assert.deepEqual(await read('control.schema.json'), z.toJSONSchema(controlSchema))
})

test('portable simulated traces validate against JSON Schema and replay identically', async () => {
  const ajv = new Ajv2020({ validateFormats: false, strict: false })
  const validate = ajv.compile(await read('observation.schema.json'))
  for (const name of ['madd', 'ghunnah', 'corrected', 'retry', 'exam', 'uncertain'] as const) {
    const actual = await read('examples/' + name + '.json')
    assert.deepEqual(actual, exampleTrace(name))
    for (const event of actual) {
      assert.ok(validate(event), JSON.stringify(validate.errors))
      assert.equal(event.provider, 'example')
    }
  }
})
