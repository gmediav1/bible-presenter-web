import assert from "node:assert/strict"
import test from "node:test"
import { expandReferenceRange, resolveBibleBook, suggestBibleBooks } from "../shared/bible-books.js"

test("short English aliases produce canonical suggestions", () => {
  assert.equal(suggestBibleBooks("mat")[0].reference, "Matthew")
  assert.equal(suggestBibleBooks("ps 23:1-2")[0].reference, "Psalms 23:1-2")
})

test("German aliases and umlauts work", () => {
  assert.equal(suggestBibleBooks("joh 3:16")[0].reference, "John 3:16")
  assert.equal(suggestBibleBooks("1 kor 13")[0].reference, "1 Corinthians 13")
  assert.equal(resolveBibleBook("Matthäus").code, "MAT")
  assert.deepEqual(suggestBibleBooks("1 kor 13").map((book) => book.name), ["1 Corinthians"])
})

test("common spelling mistakes still find the intended book", () => {
  assert.equal(suggestBibleBooks("mathew")[0].name, "Matthew")
  assert.equal(suggestBibleBooks("psamls")[0].name, "Psalms")
})

test("ten verse ranges expand compact and canonical references", () => {
  assert.equal(expandReferenceRange("joh3:1"), "John 3:1-10")
  assert.equal(expandReferenceRange("Joh 3:16"), "John 3:16-25")
  assert.equal(expandReferenceRange("1 kor13:4", 10), "1 Corinthians 13:4-13")
  assert.equal(expandReferenceRange("Ps 23"), null)
})
