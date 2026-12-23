import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'host_crypto.dart';

/// Host zlib primitives matching `packages/shared/app/modules/catalog/index.ts`.
class HostZlib {
  const HostZlib._();

  static Object deflate(Object? data, {String encoding = 'binary'}) {
    final input = HostCrypto.toBytes(data);
    final compressed = Uint8List.fromList(ZLibCodec().encode(input));
    return encoding == 'base64' ? base64.encode(compressed) : compressed;
  }

  static Object inflate(Object? data, {String encoding = 'binary'}) {
    final input = data is String
        ? Uint8List.fromList(base64.decode(data))
        : HostCrypto.toBytes(data);
    final decompressed = Uint8List.fromList(ZLibCodec().decode(input));
    return encoding == 'utf-8' || encoding == 'utf8'
        ? utf8.decode(decompressed, allowMalformed: true)
        : decompressed;
  }

  static Object gzip(Object? data, {String encoding = 'binary'}) {
    final input = HostCrypto.toBytes(data);
    final compressed = Uint8List.fromList(GZipCodec().encode(input));
    return encoding == 'base64' ? base64.encode(compressed) : compressed;
  }

  static Object gunzip(Object? data, {String encoding = 'binary'}) {
    final input = data is String
        ? Uint8List.fromList(base64.decode(data))
        : HostCrypto.toBytes(data);
    final decompressed = Uint8List.fromList(GZipCodec().decode(input));
    return encoding == 'utf-8' || encoding == 'utf8'
        ? utf8.decode(decompressed, allowMalformed: true)
        : decompressed;
  }
}
