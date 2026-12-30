import assert from 'node:assert/strict'
import { suite, test } from 'node:test'
import { barsOf, readIsbn } from '../isbn.ts'

suite('An ISBN', () => {
  test('can be written in many ways', () => {
    for (const [written, digits, text] of [
      ['978-0-306-40615-7', '9780306406157', '978-0-306-40615-7'], ['9780306406157', '9780306406157', '9780306406157'], ['ISBN 978 0 306 40615 7', '9780306406157', '978-0-306-40615-7'],
      ['ISBN-13: 978–0–306–40615–7', '9780306406157', '978-0-306-40615-7'], ['979-10-90636-07-1', '9791090636071', '979-10-90636-07-1'], ['978-0-306-40615-7 (paperback)', '9780306406157', '978-0-306-40615-7'], [' -978-0-306-40615-7 - ', '9780306406157', '978-0-306-40615-7'],
    ] as const) assert.deepEqual(readIsbn(written), { digits, text })
  })

  test('with 10 digits gets 13', () => {
    assert.deepEqual(readIsbn('0-306-40615-2'), { digits: '9780306406157', text: '978-0-306-40615-7', short: '0-306-40615-2' })
    assert.deepEqual(readIsbn('0-306-40615-2-'), readIsbn('0-306-40615-2'))
    assert.deepEqual(readIsbn('ISBN-10: 080442957x'), { digits: '9780804429573', text: '9780804429573', short: '080442957X' })
  })

  test('with a typo is noticed', () => {
    for (const written of ['978-0-306-40615-8', '978-0-306-40651-7', '0-306-40615-3', '0804429570']) assert.match((readIsbn(written) as { problem: string }).problem, /typo/, written)
    for (const written of ['12345', '4006381333931', '978-0-306-40615', 'none yet']) assert.match((readIsbn(written) as { problem: string }).problem, /isn't an ISBN/, written)
  })

  test('has the bars that a scanner expects', () => {
    const drawn = (digits: string) => barsOf(digits).reduce((all, [start, width]) => all.padEnd(start, '0') + '1'.repeat(width), '')
    assert.equal(drawn('9780306406157'), '10101110110001001010011101111010100111010111101010101110011100101010000110011010011101000100101')
  })
})
