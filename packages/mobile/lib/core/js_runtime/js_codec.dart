import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:qjs/qjs.dart';

/// Utilities for converting between Dart values and QuickJS [JSValue]s,
/// including binary `Uint8Array`/`ArrayBuffer` and async `Promise` awaiting.
class JsCodec {
  const JsCodec._();

  /// Installs tiny JS helpers on `globalThis.__dartCodec__` used to convert
  /// binary buffers and JSON structures safely across the FFI boundary.
  static void installHelpers(JSRuntime rt) {
    rt.evaluateJavascript(r'''
      globalThis.__dartCodec__ = {
        toUint8Array(ab) {
          return new Uint8Array(ab);
        },
        extractBytes(val) {
          if (val == null) return null;
          if (val instanceof ArrayBuffer) return val;
          if (ArrayBuffer.isView(val)) {
            if (val.byteOffset === 0 && val.byteLength === val.buffer.byteLength) {
              return val.buffer;
            }
            return val.buffer.slice(val.byteOffset, val.byteOffset + val.byteLength);
          }
          return null;
        },
        toJson(val) {
          return JSON.stringify(val, (_k, v) => {
            if (ArrayBuffer.isView(v)) {
              return { __bin_b64__: __dartBinToB64__(v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength)) };
            }
            if (v instanceof ArrayBuffer) {
              return { __bin_b64__: __dartBinToB64__(v) };
            }
            return v;
          });
        },
        fromJson(str) {
          return JSON.parse(str, (_k, v) => {
            if (v && typeof v === 'object' && typeof v.__bin_b64__ === 'string') {
              return new Uint8Array(__dartB64ToBin__(v.__bin_b64__));
            }
            return v;
          });
        }
      };
    ''', sourceUrl: 'dart_codec.js');

    rt.global['__dartBinToB64__'] = JSFunction.createFromHostFunction(
      rt,
      (rt, _, args) {
        if (args.isEmpty || !args[0].isArrayBuffer) {
          return JSValue.string(rt, '');
        }
        final bytes = args[0].asArrayBuffer.data;
        return JSValue.string(rt, base64.encode(bytes));
      },
      name: '__dartBinToB64__',
      length: 1,
    ).asValue;

    rt.global['__dartB64ToBin__'] = JSFunction.createFromHostFunction(
      rt,
      (rt, _, args) {
        if (args.isEmpty || !args[0].isString) {
          return JSArrayBuffer.create(rt, 0).asValue;
        }
        final bytes = Uint8List.fromList(base64.decode(args[0].asDartString));
        return JSArrayBuffer.fromBytes(rt, bytes).asValue;
      },
      name: '__dartB64ToBin__',
      length: 1,
    ).asValue;
  }

  /// Extracts raw bytes if [val] is a `Uint8Array`, `ArrayBuffer`, or `String`.
  static Object? extractBinaryOrString(JSRuntime rt, JSValue val) {
    if (val.isUndefined || val.isNull) return null;
    if (val.isString) return val.asDartString;
    if (val.isArrayBuffer) {
      return Uint8List.fromList(val.asArrayBuffer.data);
    }
    if (val.isObject) {
      final extractor = rt.global['__dartCodec__'].asObject['extractBytes'].asFunctionOrNull;
      if (extractor != null) {
        final ab = extractor([val]);
        if (ab.isArrayBuffer) {
          return Uint8List.fromList(ab.asArrayBuffer.data);
        }
      }
    }
    return toDart(rt, val);
  }

  /// Converts a [Uint8List] to a JS `Uint8Array`.
  static JSValue bytesToJsUint8Array(JSRuntime rt, Uint8List bytes) {
    final ab = JSArrayBuffer.fromBytes(rt, bytes).asValue;
    final toU8 = rt.global['__dartCodec__'].asObject['toUint8Array'].asFunctionUnsafe;
    return toU8([ab]);
  }

  /// Converts a Dart value (Map/List/Uint8List/primitives) into a [JSValue].
  static JSValue fromDart(JSRuntime rt, Object? value) {
    if (value == null) return JSValue.null_(rt);
    if (value is bool) return JSValue.boolean(rt, value);
    if (value is num) return JSValue.number(rt, value.toDouble());
    if (value is String) return JSValue.string(rt, value);
    if (value is Uint8List) return bytesToJsUint8Array(rt, value);

    final encoded = jsonEncode(_prepareForJson(value));
    final fromJson = rt.global['__dartCodec__'].asObject['fromJson'].asFunctionUnsafe;
    return fromJson([JSValue.string(rt, encoded)]);
  }

  /// Converts a [JSValue] into a Dart value (preserving binary buffers as [Uint8List]).
  static dynamic toDart(JSRuntime rt, JSValue value) {
    if (value.isUndefined || value.isNull) return null;
    if (value.isBoolean) return value.asBoolean;
    if (value.isNumber) {
      final d = value.asNumber;
      if (d.isFinite && d == d.truncateToDouble()) return d.toInt();
      return d;
    }
    if (value.isString) return value.asDartString;
    if (value.isArrayBuffer) return Uint8List.fromList(value.asArrayBuffer.data);

    final toJson = rt.global['__dartCodec__'].asObject['toJson'].asFunctionUnsafe;
    final jsonVal = toJson([value]);
    if (!jsonVal.isString) return null;
    final decoded = jsonDecode(jsonVal.asDartString);
    return _restoreBinaryFromJson(decoded);
  }

  /// Awaits a JS Promise (or returns immediately if [value] is non-thenable).
  static Future<dynamic> awaitJsValue(JSRuntime rt, JSValue value) {
    if (!value.isObject) {
      return Future.value(toDart(rt, value));
    }
    final obj = value.asObject;
    final thenFn = obj['then'].asFunctionOrNull;
    if (thenFn == null) {
      return Future.value(toDart(rt, value));
    }

    final completer = Completer<dynamic>();
    final onResolve = JSFunction.createFromHostFunction(
      rt,
      (rt, _, args) {
        if (!completer.isCompleted) {
          final res = args.isEmpty ? null : toDart(rt, args.first);
          completer.complete(res);
        }
        return JSValue.undefined(rt);
      },
      name: 'onResolve',
      length: 1,
    );
    final onReject = JSFunction.createFromHostFunction(
      rt,
      (rt, _, args) {
        if (!completer.isCompleted) {
          final errMsg = args.isEmpty
              ? 'JS Promise rejected'
              : _formatJsError(rt, args.first);
          completer.completeError(Exception(errMsg));
        }
        return JSValue.undefined(rt);
      },
      name: 'onReject',
      length: 1,
    );

    thenFn([onResolve.asValue, onReject.asValue], value);
    return completer.future;
  }

  static String _formatJsError(JSRuntime rt, JSValue err) {
    if (err.isString) return err.asDartString;
    if (err.isObject) {
      final msg = err.asObject['message'];
      if (msg.isString) return msg.asDartString;
    }
    try {
      return toDart(rt, err)?.toString() ?? 'Unknown JS error';
    } catch (_) {
      return 'Unknown JS error';
    }
  }

  static dynamic _prepareForJson(Object? value) {
    if (value is Uint8List) {
      return {'__bin_b64__': base64.encode(value)};
    }
    if (value is Map) {
      return {
        for (final e in value.entries) e.key.toString(): _prepareForJson(e.value),
      };
    }
    if (value is List) {
      return value.map(_prepareForJson).toList();
    }
    return value;
  }

  static dynamic _restoreBinaryFromJson(dynamic value) {
    if (value is Map) {
      if (value.length == 1 && value['__bin_b64__'] is String) {
        return Uint8List.fromList(base64.decode(value['__bin_b64__'] as String));
      }
      return {
        for (final e in value.entries)
          e.key.toString(): _restoreBinaryFromJson(e.value),
      };
    }
    if (value is List) {
      return value.map(_restoreBinaryFromJson).toList();
    }
    return value;
  }
}
