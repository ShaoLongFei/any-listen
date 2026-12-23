import 'dart:convert';
import 'dart:math';
import 'dart:typed_data';

import 'package:asn1lib/asn1lib.dart';
import 'package:crypto/crypto.dart' as dart_crypto;
import 'package:pointycastle/export.dart';

/// Host cryptographic primitives matching
/// `packages/shared/app/modules/worker/extensionService/vm/hostContext/hostFuncs.ts`
/// and `packages/shared/app/modules/catalog/index.ts`.
class HostCrypto {
  const HostCrypto._();

  static final Random _secureRandom = Random.secure();

  static Uint8List toBytes(Object? input) {
    if (input is Uint8List) return input;
    if (input is List<int>) return Uint8List.fromList(input);
    if (input is List) {
      return Uint8List.fromList(input.map((e) => (e as num).toInt() & 0xff).toList());
    }
    if (input is String) return Uint8List.fromList(utf8.encode(input));
    return Uint8List(0);
  }

  static String encodeBytes(Uint8List bytes, String encoding) {
    switch (encoding.toLowerCase()) {
      case 'base64':
        return base64.encode(bytes);
      case 'hex':
        return _bytesToHex(bytes);
      case 'utf8':
      case 'utf-8':
        return utf8.decode(bytes, allowMalformed: true);
      case 'binary':
      case 'latin1':
      default:
        return latin1.decode(bytes);
    }
  }

  static Uint8List decodeString(String input, String format) {
    switch (format.toLowerCase()) {
      case 'base64':
        return Uint8List.fromList(base64.decode(input));
      case 'hex':
        return _hexToBytes(input);
      case 'binary':
      case 'latin1':
        return Uint8List.fromList(latin1.encode(input));
      case 'utf8':
      case 'utf-8':
      default:
        return Uint8List.fromList(utf8.encode(input));
    }
  }

  static String md5(Object? data) => dart_crypto.md5.convert(toBytes(data)).toString();
  static String sha1(Object? data) => dart_crypto.sha1.convert(toBytes(data)).toString();
  static String sha256(Object? data) => dart_crypto.sha256.convert(toBytes(data)).toString();
  static String sha512(Object? data) => dart_crypto.sha512.convert(toBytes(data)).toString();

  static Uint8List randomBytes(int size) {
    final len = size.clamp(0, 65536);
    final out = Uint8List(len);
    for (var i = 0; i < len; i++) {
      out[i] = _secureRandom.nextInt(256);
    }
    return out;
  }

  /// Mirrors `api.utils.dataConverter(input, format, toFormat)`.
  static Object dataConverter(
    Object? input, {
    String format = 'utf-8',
    String toFormat = 'binary',
  }) {
    if (input is String) {
      final buf = decodeString(input, format);
      if (toFormat == 'binary') return buf;
      return encodeBytes(buf, toFormat);
    }
    final bytes = toBytes(input);
    return encodeBytes(bytes, format);
  }

  /// Mirrors `utils_aes_encrypt` in `hostFuncs.ts`.
  /// Note: Node's `crypto.createCipheriv('aes-128-ecb', ...)` uses PKCS7 padding by default
  /// even when the constant key is named `ECB_128_NoPadding`.
  static String aesEncrypt(
    String mode,
    Object? data,
    Object? key,
    Object? iv,
  ) {
    if (mode != 'CBC_128_PKCS7Padding' && mode != 'ECB_128_NoPadding') {
      return '';
    }
    try {
      final dataBuf = toBytes(data);
      final keyBuf = toBytes(key);
      final ivBuf = toBytes(iv);

      final BlockCipher baseCipher = mode == 'CBC_128_PKCS7Padding'
          ? CBCBlockCipher(AESEngine())
          : ECBBlockCipher(AESEngine());
      final padded = PaddedBlockCipherImpl(PKCS7Padding(), baseCipher);
      final PaddedBlockCipherParameters<CipherParameters?, CipherParameters?> params =
          mode == 'CBC_128_PKCS7Padding'
              ? PaddedBlockCipherParameters<ParametersWithIV<KeyParameter>, Null>(
                  ParametersWithIV<KeyParameter>(KeyParameter(keyBuf), ivBuf),
                  null,
                )
              : PaddedBlockCipherParameters<KeyParameter, Null>(
                  KeyParameter(keyBuf),
                  null,
                );
      padded.init(true, params);
      final encrypted = padded.process(dataBuf);
      return base64.encode(encrypted);
    } catch (_) {
      return '';
    }
  }

  /// Mirrors `utils_aes_decrypt` in `hostFuncs.ts`.
  static String aesDecrypt(
    String mode,
    Object? data,
    Object? key,
    Object? iv, {
    String encoding = 'binary',
  }) {
    if (mode != 'CBC_128_PKCS7Padding' && mode != 'ECB_128_NoPadding') {
      return '';
    }
    try {
      final dataBuf = toBytes(data);
      final keyBuf = toBytes(key);
      final ivBuf = toBytes(iv);

      final BlockCipher baseCipher = mode == 'CBC_128_PKCS7Padding'
          ? CBCBlockCipher(AESEngine())
          : ECBBlockCipher(AESEngine());
      final padded = PaddedBlockCipherImpl(PKCS7Padding(), baseCipher);
      final PaddedBlockCipherParameters<CipherParameters?, CipherParameters?> params =
          mode == 'CBC_128_PKCS7Padding'
              ? PaddedBlockCipherParameters<ParametersWithIV<KeyParameter>, Null>(
                  ParametersWithIV<KeyParameter>(KeyParameter(keyBuf), ivBuf),
                  null,
                )
              : PaddedBlockCipherParameters<KeyParameter, Null>(
                  KeyParameter(keyBuf),
                  null,
                );
      padded.init(false, params);
      final decrypted = padded.process(dataBuf);
      return encodeBytes(decrypted, encoding);
    } catch (_) {
      return '';
    }
  }

  /// Mirrors `utils_rsa_encrypt` in `hostFuncs.ts`:
  /// left-pads input with zero bytes to 128 bytes, encrypts with public key, returns base64.
  static String rsaEncrypt(String mode, Object? data, Object? key) {
    if (mode != 'RSA_NO_PADDING' && mode != 'RSA_PKCS1_OAEP_PADDING') {
      return '';
    }
    try {
      final rawData = toBytes(data);
      final keyPem = key is String ? key : utf8.decode(toBytes(key));
      final pubKey = _parsePublicKeyFromPem(keyPem);
      final keyByteLen = (pubKey.modulus!.bitLength + 7) ~/ 8;

      Uint8List dataBuf = rawData;
      if (rawData.length < 128) {
        dataBuf = Uint8List(128);
        dataBuf.setRange(128 - rawData.length, 128, rawData);
      }

      if (mode == 'RSA_NO_PADDING') {
        final engine = RSAEngine()..init(true, PublicKeyParameter<RSAPublicKey>(pubKey));
        final out = engine.process(dataBuf);
        final fixed = _leftPadBytes(out, keyByteLen);
        return base64.encode(fixed);
      } else {
        final engine = OAEPEncoding(RSAEngine())
          ..init(true, PublicKeyParameter<RSAPublicKey>(pubKey));
        final out = engine.process(dataBuf);
        return base64.encode(out);
      }
    } catch (_) {
      return '';
    }
  }

  /// Mirrors `utils_rsa_decrypt` in `hostFuncs.ts`.
  static String rsaDecrypt(
    String mode,
    Object? data,
    Object? key, {
    String encoding = 'binary',
  }) {
    if (mode != 'RSA_NO_PADDING' && mode != 'RSA_PKCS1_OAEP_PADDING') {
      return '';
    }
    try {
      final rawData = toBytes(data);
      final keyPem = key is String ? key : utf8.decode(toBytes(key));
      final privKey = _parsePrivateKeyFromPem(keyPem);

      Uint8List dataBuf = rawData;
      if (rawData.length < 128) {
        dataBuf = Uint8List(128);
        dataBuf.setRange(128 - rawData.length, 128, rawData);
      }

      final AsymmetricBlockCipher engine = mode == 'RSA_NO_PADDING'
          ? (RSAEngine()..init(false, PrivateKeyParameter<RSAPrivateKey>(privKey)))
          : (OAEPEncoding(RSAEngine())
            ..init(false, PrivateKeyParameter<RSAPrivateKey>(privKey)));
      final out = engine.process(dataBuf);
      return encodeBytes(out, encoding);
    } catch (_) {
      return '';
    }
  }

  static RSAPublicKey _parsePublicKeyFromPem(String pem) {
    final cleaned = pem
        .replaceAll(RegExp(r'-----[A-Z ]+-----'), '')
        .replaceAll(RegExp(r'\s+'), '');
    final der = base64.decode(cleaned);
    final topSeq = ASN1Parser(Uint8List.fromList(der)).nextObject() as ASN1Sequence;
    if (topSeq.elements.length == 2 && topSeq.elements[1] is ASN1BitString) {
      // SubjectPublicKeyInfo (X.509)
      final bitString = topSeq.elements[1] as ASN1BitString;
      final pkSeq = ASN1Parser(Uint8List.fromList(bitString.contentBytes())).nextObject()
          as ASN1Sequence;
      final modulus = (pkSeq.elements[0] as ASN1Integer).valueAsBigInteger;
      final exponent = (pkSeq.elements[1] as ASN1Integer).valueAsBigInteger;
      return RSAPublicKey(modulus, exponent);
    }
    // PKCS#1 RSAPublicKey
    final modulus = (topSeq.elements[0] as ASN1Integer).valueAsBigInteger;
    final exponent = (topSeq.elements[1] as ASN1Integer).valueAsBigInteger;
    return RSAPublicKey(modulus, exponent);
  }

  static RSAPrivateKey _parsePrivateKeyFromPem(String pem) {
    final cleaned = pem
        .replaceAll(RegExp(r'-----[A-Z ]+-----'), '')
        .replaceAll(RegExp(r'\s+'), '');
    final der = base64.decode(cleaned);
    final topSeq = ASN1Parser(Uint8List.fromList(der)).nextObject() as ASN1Sequence;
    ASN1Sequence pkSeq = topSeq;
    // PKCS#8 PrivateKeyInfo wraps PKCS#1 inside an OCTET STRING at index 2
    if (topSeq.elements.length >= 3 && topSeq.elements[2] is ASN1OctetString) {
      final octets = (topSeq.elements[2] as ASN1OctetString).octets;
      pkSeq = ASN1Parser(Uint8List.fromList(octets)).nextObject() as ASN1Sequence;
    }
    final modulus = (pkSeq.elements[1] as ASN1Integer).valueAsBigInteger;
    final privateExponent = (pkSeq.elements[3] as ASN1Integer).valueAsBigInteger;
    final p = (pkSeq.elements[4] as ASN1Integer).valueAsBigInteger;
    final q = (pkSeq.elements[5] as ASN1Integer).valueAsBigInteger;
    return RSAPrivateKey(modulus, privateExponent, p, q);
  }

  static Uint8List _leftPadBytes(Uint8List bytes, int targetLen) {
    if (bytes.length == targetLen) return bytes;
    if (bytes.length > targetLen) {
      return bytes.sublist(bytes.length - targetLen);
    }
    final out = Uint8List(targetLen);
    out.setRange(targetLen - bytes.length, targetLen, bytes);
    return out;
  }

  static String _bytesToHex(Uint8List bytes) {
    final sb = StringBuffer();
    for (final b in bytes) {
      sb.write(b.toRadixString(16).padLeft(2, '0'));
    }
    return sb.toString();
  }

  static Uint8List _hexToBytes(String hex) {
    final clean = hex.replaceAll(RegExp(r'\s+'), '');
    final len = clean.length ~/ 2;
    final out = Uint8List(len);
    for (var i = 0; i < len; i++) {
      out[i] = int.parse(clean.substring(i * 2, i * 2 + 2), radix: 16);
    }
    return out;
  }
}
