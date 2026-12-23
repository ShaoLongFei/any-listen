import 'dart:convert';
import 'dart:typed_data';

import 'package:charset/charset.dart';

import 'host_crypto.dart';

/// Host character-encoding bridge matching `iconv-lite` calls in `hostFuncs.ts`.
class HostIconv {
  const HostIconv._();

  static Encoding _resolveEncoding(String name) {
    final normalized = name.trim().toLowerCase().replaceAll('_', '-');
    switch (normalized) {
      case 'utf8':
      case 'utf-8':
        return utf8;
      case 'gbk':
      case 'gb2312':
      case 'gb18030':
      case 'cp936':
        return gbk;
      case 'latin1':
      case 'iso-8859-1':
      case 'binary':
        return latin1;
      case 'ascii':
        return ascii;
      case 'utf16':
      case 'utf-16':
      case 'utf16le':
      case 'utf-16le':
        return utf16;
      case 'euc-jp':
        return eucJp;
      case 'shift-jis':
      case 'shiftjis':
      case 'sjis':
        return shiftJis;
      case 'euc-kr':
        return eucKr;
      default:
        return Charset.getByName(normalized) ?? utf8;
    }
  }

  static String decode(Object? data, String encoding) {
    final bytes = HostCrypto.toBytes(data);
    final codec = _resolveEncoding(encoding);
    try {
      return codec.decode(bytes);
    } catch (_) {
      return utf8.decode(bytes, allowMalformed: true);
    }
  }

  static Uint8List encode(String data, String encoding) {
    final codec = _resolveEncoding(encoding);
    return Uint8List.fromList(codec.encode(data));
  }
}
