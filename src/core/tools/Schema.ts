import { type } from "arktype"

export const Field = type.module({
  base: {
    label: "string",
    "typeString?": "string",
    default: "unknown.any",
  },
  String: {
    "...": "base",
    type: "'string'",
    "default?": "string",
  },

  Text: {
    "...": "base",
    type: "'text'",
    "default?": "string",
  },

  Number: {
    "...": "base",
    type: "'number'",
    "default?": "number",
    "min?": "number",
    "max?": "number",
    "step?": "number",
  },

  Boolean: {
    "...": "base",
    type: "'boolean'",
    "default?": "boolean",
  },
  Enum: {
    "...": "base",
    type: "'enum'",
    options: "string[]",
    "default?": "string",
  },
  Array: {
    "...": "base",
    type: "'array'",
    item: "Type",
    default: "unknown.any[]",
  },
  Object: {
    "...": "base",
    "default?": "unknown.any",
    type: "'object'",
    fields: { "[string]": "Type" },
  },

  Type: "String | Text | Number | Boolean | Enum | Array | Object ",
})

export type Field = typeof Field.Type.infer
export const Schema = type({ "[string]": Field.Type })
export type Schema = typeof Schema.infer