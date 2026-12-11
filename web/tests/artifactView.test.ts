import { describe, expect, it } from 'vitest'
import { numberOf, parseOutput } from '../shared/artifactView.ts'

describe('auto', () => {
  it('reads JSON records as a table, numbers as a chart, an object as key/values, a number as a number', () => {
    expect(parseOutput('[{"pod":"a","gpu":2},{"pod":"b","cost":0.4,"meta":{"x":1},"gone":null}]', 'auto')).toEqual({
      kind: 'table', columns: ['pod', 'gpu', 'cost', 'meta', 'gone'], rows: [['a', '2', '', '', ''], ['b', '', '0.4', '{"x":1}', '']],
    })
    expect(parseOutput('[3,1,2]', 'auto')).toEqual({ kind: 'chart', x: 'n', series: [{ name: 'value', points: [[0, 3], [1, 1], [2, 2]] }] })
    expect(parseOutput('{"balance":12.5,"currency":"USD"}', 'auto')).toEqual({ kind: 'kv', pairs: [['balance', '12.5'], ['currency', 'USD']] })
    expect(parseOutput('{"value":4.2,"label":"USD/h"}', 'auto')).toEqual({ kind: 'number', value: 4.2, label: 'USD/h' })
    expect(parseOutput('{"value":4.2}', 'auto')).toEqual({ kind: 'number', value: 4.2, label: '' })
    expect(parseOutput('7', 'auto')).toEqual({ kind: 'number', value: 7, label: '' })
    expect(parseOutput('[["name","state"],["a","up"]]', 'auto')).toEqual({ kind: 'table', columns: ['name', 'state'], rows: [['a', 'up']] })
    expect(parseOutput('["a",1]', 'auto')).toEqual({ kind: 'text', text: 'a\n1' })
    expect(parseOutput('[]', 'auto')).toEqual({ kind: 'empty' })
    expect(parseOutput('"hello"', 'auto')).toEqual({ kind: 'text', text: 'hello' })
    expect(parseOutput('true', 'auto')).toEqual({ kind: 'text', text: 'true' })
  })

  it('reads CLI columns as a table and columns of numbers as a chart', () => {
    expect(parseOutput('NAME     STATUS    AGE\npod-a    Running   2h\npod-b    Pending   1m\n', 'auto')).toEqual({
      kind: 'table', columns: ['NAME', 'STATUS', 'AGE'], rows: [['pod-a', 'Running', '2h'], ['pod-b', 'Pending', '1m']],
    })
    expect(parseOutput('id\tgpu\n1\tA100', 'auto')).toMatchObject({ kind: 'table', columns: ['id', 'gpu'] })
    expect(parseOutput('| a | b |\n|---|---|\n| 1 | x |', 'auto')).toEqual({ kind: 'table', columns: ['a', 'b'], rows: [['1', 'x']] })
    expect(parseOutput('index, name, utilization.gpu [%]\n0, NVIDIA A100, 87 %', 'auto')).toEqual({ kind: 'table', columns: ['index', 'name', 'utilization.gpu [%]'], rows: [['0', 'NVIDIA A100', '87 %']] })
    expect(parseOutput('step loss\n1 2.3\n2 1.9\n3 1.6\n4 1.4\n5 1.3', 'auto')).toMatchObject({ kind: 'chart', x: 'step', series: [{ name: 'loss', points: [[1, 2.3], [2, 1.9], [3, 1.6], [4, 1.4], [5, 1.3]] }] })
    expect(parseOutput('step loss\n1 2.3\n2 1.9', 'auto')).toMatchObject({ kind: 'table' })   // too few to draw
    expect(parseOutput('a b c\n1 2\n3 4\n5 6\n7 8\n9 10', 'chart')).toEqual({ kind: 'text', text: 'a b c\n1 2\n3 4\n5 6\n7 8\n9 10' })   // header does not fit
    expect(parseOutput('a b\nc d', 'auto')).toEqual({ kind: 'table', columns: ['a', 'b'], rows: [['c', 'd']] })
    expect(parseOutput('1 0.9\n2 0.7', 'auto')).toEqual({ kind: 'chart', x: 'x', series: [{ name: 'series 1', points: [[1, 0.9], [2, 0.7]] }] })
    expect(parseOutput('just one line of words', 'auto')).toEqual({ kind: 'text', text: 'just one line of words' })
    expect(parseOutput('a b\nc', 'auto')).toEqual({ kind: 'text', text: 'a b\nc' })
    expect(parseOutput('only\nsingles', 'auto')).toEqual({ kind: 'text', text: 'only\nsingles' })
    expect(parseOutput('   \n', 'auto')).toEqual({ kind: 'empty' })
  })
})

describe('asked views', () => {
  it('markdown, html and text are taken as they are', () => {
    expect(parseOutput('# Hi\n', 'markdown')).toEqual({ kind: 'markdown', text: '# Hi' })
    expect(parseOutput('<b>x</b>', 'html')).toEqual({ kind: 'html', html: '<b>x</b>' })
    expect(parseOutput('[1,2]', 'text')).toEqual({ kind: 'text', text: '[1,2]' })
    expect(parseOutput('', 'text')).toEqual({ kind: 'empty' })
  })

  it('number takes the number it can find', () => {
    expect(parseOutput('balance: 12.5 USD', 'number')).toEqual({ kind: 'number', value: 12.5, label: '' })
    expect(parseOutput('{"value":3}', 'number')).toEqual({ kind: 'number', value: 3, label: '' })
    expect(parseOutput('no digits', 'number')).toEqual({ kind: 'text', text: 'no digits' })
  })

  it('chart reads JSON numbers and records, numeric columns with or without a header', () => {
    expect(parseOutput('[{"step":1,"loss":2},{"step":2,"loss":1.5}]', 'chart')).toEqual({ kind: 'chart', x: 'step', series: [{ name: 'loss', points: [[1, 2], [2, 1.5]] }] })
    expect(parseOutput('[]', 'chart')).toMatchObject({ kind: 'text' })
    expect(parseOutput('[5,6]', 'chart')).toMatchObject({ kind: 'chart' })
    expect(parseOutput('[{"a":"x","b":1},{"a":"y","b":2}]', 'chart')).toMatchObject({ kind: 'text' })
    expect(parseOutput('["a"]', 'chart')).toMatchObject({ kind: 'text' })
    expect(parseOutput('step loss acc\n1 2 0.1\n2 1.5 0.2', 'chart')).toEqual({
      kind: 'chart', x: 'step', series: [{ name: 'loss', points: [[1, 2], [2, 1.5]] }, { name: 'acc', points: [[1, 0.1], [2, 0.2]] }],
    })
    expect(parseOutput('1,2\n3,4', 'chart')).toMatchObject({ kind: 'chart', x: 'x' })
    expect(parseOutput('{"a":1}', 'chart')).toMatchObject({ kind: 'text' })
    expect(parseOutput('words here', 'chart')).toMatchObject({ kind: 'text' })
  })

  it('table reads JSON tables and CLI columns, and falls back to text', () => {
    expect(parseOutput('[{"a":1}]', 'table')).toMatchObject({ kind: 'table', columns: ['a'] })
    expect(parseOutput('{"a":1}', 'table')).toMatchObject({ kind: 'text' })
    expect(parseOutput('A  B\n1  2', 'table')).toMatchObject({ kind: 'table', rows: [['1', '2']] })
    expect(parseOutput('one line', 'table')).toMatchObject({ kind: 'text' })
  })
})

describe('the number an output stands for', () => {
  it('is a JSON number, a value field, or a lone line ending in a number', () => {
    expect(numberOf('  ')).toBeNull()
    expect(numberOf('42')).toBe(42)
    expect(numberOf('{"value":-1.5}')).toBe(-1.5)
    expect(numberOf('{"other":1}')).toBeNull()
    expect(numberOf('balance 12.50 $')).toBe(12.5)
    expect(numberOf('loss 0.31\nacc 0.9')).toBeNull()
    expect(numberOf('nothing')).toBeNull()
  })
})
