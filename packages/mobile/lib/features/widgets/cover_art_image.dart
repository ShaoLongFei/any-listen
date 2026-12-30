import 'dart:io';

import 'package:cached_network_image/cached_network_image.dart';
import 'package:flutter/material.dart';

import '../../theme/app_skin.dart';

/// Unified cover image widget that attaches browser User-Agent & CDN Referer
/// headers so NetEase (`p1/p2.music.126.net`), QQ Music, Kugou, Kuwo, and Migu
/// CDNs never reject Dart's default `Dart/x.y` User-Agent with HTTP 403.
class CoverArtImage extends StatelessWidget {
  const CoverArtImage({
    super.key,
    required this.url,
    this.localFilePath,
    this.width,
    this.height,
    this.borderRadius = 8,
    this.isCircle = false,
    this.iconSize = 24,
    this.thumbnailSize = 400,
  });

  final String? url;
  final String? localFilePath;
  final double? width;
  final double? height;
  final double borderRadius;
  final bool isCircle;
  final double iconSize;
  final int thumbnailSize;

  static const String browserUserAgent =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 '
      '(KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';

  static String? normalizeUrl(String? raw, {int thumbnailSize = 400}) {
    if (raw == null) return null;
    var trimmed = raw.trim();
    if (trimmed.isEmpty) return null;
    final lowerRaw = trimmed.toLowerCase();
    if (lowerRaw == 'no_pic' ||
        lowerRaw.contains('/undefined/') ||
        lowerRaw.endsWith('/undefined') ||
        lowerRaw.contains('/null/')) {
      return null;
    }
    if (trimmed.contains('{size}')) {
      trimmed = trimmed.replaceAll('{size}', '$thumbnailSize');
    }
    if (trimmed.startsWith('//')) {
      trimmed = 'https:$trimmed';
    } else if (trimmed.startsWith('http://')) {
      final lower = trimmed.toLowerCase();
      if (lower.contains('music.126.net') ||
          lower.contains('gtimg.cn') ||
          lower.contains('qq.com')) {
        trimmed = 'https://${trimmed.substring(7)}';
      }
    }
    if (!trimmed.startsWith('http://') && !trimmed.startsWith('https://')) {
      return null;
    }
    // NetEase CDN supports ?param=400y400 for crisp, fast-loading thumbnails
    if (trimmed.contains('music.126.net') && !trimmed.contains('?')) {
      trimmed = '$trimmed?param=${thumbnailSize}y$thumbnailSize';
    }
    return trimmed;
  }

  static Map<String, String> headersForUrl(String url) {
    final lower = url.toLowerCase();
    final headers = <String, String>{
      'User-Agent': browserUserAgent,
      'Accept': 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
    };
    if (lower.contains('music.126.net') || lower.contains('163.com')) {
      headers['Referer'] = 'https://music.163.com/';
    } else if (lower.contains('gtimg.cn') || lower.contains('qq.com')) {
      headers['Referer'] = 'https://y.qq.com/';
    } else if (lower.contains('kugou.com')) {
      headers['Referer'] = 'https://www.kugou.com/';
    } else if (lower.contains('kuwo.cn')) {
      headers['Referer'] = 'https://www.kuwo.cn/';
    } else if (lower.contains('migu.cn')) {
      headers['Referer'] = 'https://music.migu.cn/';
    }
    return headers;
  }

  static File? _existingLocalFile(String? rawPath) {
    final trimmed = rawPath?.trim();
    if (trimmed == null || trimmed.isEmpty) return null;
    try {
      final file = File(trimmed);
      if (file.existsSync() && file.lengthSync() > 0) {
        return file;
      }
    } catch (_) {}
    return null;
  }

  @override
  Widget build(BuildContext context) {
    final normalized = normalizeUrl(url, thumbnailSize: thumbnailSize);
    final tokens = context.skinTokens;
    final placeholder = Container(
      width: width,
      height: height,
      color: tokens.washSoft,
      alignment: Alignment.center,
      child: Icon(
        Icons.album_outlined,
        size: iconSize,
        color: tokens.subtle,
      ),
    );

    final Widget networkOrPlaceholder = normalized == null
        ? placeholder
        : CachedNetworkImage(
            imageUrl: normalized,
            httpHeaders: headersForUrl(normalized),
            width: width,
            height: height,
            fit: BoxFit.cover,
            fadeInDuration: const Duration(milliseconds: 180),
            placeholder: (_, _) => placeholder,
            errorWidget: (_, _, _) => placeholder,
          );

    final localFile = _existingLocalFile(localFilePath);
    final Widget content = localFile != null
        ? Image.file(
            localFile,
            width: width,
            height: height,
            fit: BoxFit.cover,
            errorBuilder: (_, _, _) => networkOrPlaceholder,
          )
        : networkOrPlaceholder;

    if (isCircle) {
      return ClipOval(child: content);
    }
    return ClipRRect(
      borderRadius: BorderRadius.circular(borderRadius),
      child: content,
    );
  }
}
