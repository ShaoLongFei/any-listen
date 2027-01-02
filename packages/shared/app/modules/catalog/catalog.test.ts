import assert from 'node:assert/strict'
import test from 'node:test'

import { CATALOG_EXTENSION_ID, createBuiltInCatalog, getI18nMessages, pkg } from './index'

test('BuiltInCatalog manifest exposes all 5 platforms with search, charts, playlists, lyrics, and comments', () => {
  assert.equal(pkg.id, CATALOG_EXTENSION_ID)
  assert.equal(pkg.id, 'online-metadata')
  assert.equal(pkg.version, '0.4.13')
  const platforms = pkg.contributes?.resource?.map((r) => r.id) ?? []
  assert.deepEqual(platforms, ['kg', 'kw', 'wy', 'tx', 'mg'])
  for (const res of pkg.contributes?.resource ?? []) {
    for (const cap of ['musicSearch', 'musicPic', 'musicLyric', 'songlist', 'topSongs', 'musicComment']) {
      assert.ok(res.resource.includes(cap as any), `Platform ${res.id} missing ${cap}`)
    }
  }
  const zh = getI18nMessages('zh-cn')
  assert.equal(zh.kgName, '酷狗音乐')
  assert.equal(zh.wyName, '网易音乐')
})

test('BuiltInCatalog normalizes kw hotSearch and musicComment results using native host adapter', async () => {
  const catalog = createBuiltInCatalog({
    getLocale: () => 'zh-cn',
    logcat: { info: () => {}, warn: () => {}, error: () => {} },
    requestFn: (async (url: string) => {
      if (url.includes('hotword.kuwo.cn')) {
        return {
          statusCode: 200,
          headers: {},
          body: { status: 'ok', tagvalue: [{ key: '稻香' }, { key: '晴天' }] },
        }
      }
      if (url.includes('ncomment.kuwo.cn')) {
        return {
          statusCode: 200,
          headers: {},
          body: {
            code: '200',
            hot_comments_counts: 1,
            hot_comments: [
              {
                id: 'c1',
                u_id: 'u1',
                u_name: '乐迷甲',
                u_pic: 'https://example.com/avatar.jpg',
                msg: '纸刊质感配老歌太绝了',
                time: '1767268800',
                like_num: '99',
              },
            ],
          },
        }
      }
      throw new Error(`Unexpected URL: ${url}`)
    }) as any,
  })

  const hot = await catalog.resourceAction('hotSearch', { extensionId: CATALOG_EXTENSION_ID, source: 'kw' })
  assert.deepEqual(hot, ['稻香', '晴天'])

  const comments = await catalog.resourceAction('musicComment', {
    extensionId: CATALOG_EXTENSION_ID,
    source: 'kw',
    type: 'hot',
    page: 1,
    limit: 20,
    musicInfo: {
      id: 'kw_123',
      name: '晴天',
      singer: '周杰伦',
      interval: '04:29',
      meta: {
        source: 'kw',
        musicId: '123',
        albumName: '叶惠美',
        qualitys: {},
      },
    } as any,
  })
  assert.equal(comments.total, 1)
  assert.equal(comments.list.length, 1)
  assert.equal(comments.list[0].userName, '乐迷甲')
  assert.equal(comments.list[0].likedCount, 99)
  assert.equal(comments.list[0].avatar, 'https://example.com/avatar.jpg')
})

test('BuiltInCatalog v0.4.13 parses kw master quality from search results', async () => {
  const catalog = createBuiltInCatalog({
    getLocale: () => 'zh-cn',
    logcat: { info: () => {}, warn: () => {}, error: () => {} },
    requestFn: (async () => ({
      statusCode: 200,
      headers: {},
      body: {
        TOTAL: '1',
        SHOW: '1',
        abslist: [
          {
            MUSICRID: 'MUSIC_123456',
            SONGNAME: '晴天',
            ARTIST: '周杰伦',
            ALBUM: '叶惠美',
            ALBUMID: '789',
            DURATION: '269',
            web_albumpic_short: '120/s3s94/93/211513640.jpg',
            N_MINFO: 'level:ff,bitrate:20900,format:flac,size:120.5MB;level:ff,bitrate:2000,format:flac,size:32.1MB;level:p,bitrate:320,format:mp3,size:10.2MB',
          },
          {
            MUSICRID: 'MUSIC_654321',
            SONGNAME: '晴天 (翻唱)',
            ARTIST: '歌手B',
            ALBUM: '',
            ALBUMID: '0',
            DURATION: '240',
            web_albumpic_short: '',
            web_artistpic_short: '120/s4s88/11/575776886.jpg',
            N_MINFO: 'level:p,bitrate:128,format:mp3,size:3.8MB',
          },
        ],
      },
    })) as any,
  })

  const res = await catalog.resourceAction('musicSearch', {
    extensionId: CATALOG_EXTENSION_ID,
    source: 'kw',
    name: '晴天',
    page: 1,
    limit: 10,
  })
  assert.equal(res.list.length, 2)
  assert.deepEqual(res.list[0].meta.qualitys?.master, { sizeStr: '120.5MB' })
  assert.deepEqual(res.list[0].meta.qualitys?.flac, { sizeStr: '32.1MB' })
  assert.equal(res.list[0].meta.picUrl, 'https://img4.kuwo.cn/star/albumcover/300/s3s94/93/211513640.jpg')
  assert.equal(res.list[1].meta.picUrl, 'https://img1.kuwo.cn/star/starheads/300/s4s88/11/575776886.jpg')
})

test('BuiltInCatalog extracts kg search & rank cover URLs with https and 400 size', async () => {
  const catalog = createBuiltInCatalog({
    getLocale: () => 'zh-cn',
    logcat: { info: () => {}, warn: () => {}, error: () => {} },
    requestFn: (async () => ({
      statusCode: 200,
      headers: {},
      body: {
        data: {
          total: 1,
          lists: [
            {
              Audioid: 998877,
              OriSongName: '稻香',
              Suffix: '',
              Singers: [{ name: '周杰伦' }],
              Duration: 223,
              AlbumName: '魔杰座',
              AlbumID: '555',
              MixSongID: '666',
              FileHash: 'ABCDEF123456',
              FileSize: 3560000,
              HQFileSize: 0,
              SQFileSize: 0,
              ResFileSize: 0,
              Image: 'http://imge.kugou.com/stdmusic/{size}/20261229/20261229234842542718.jpg',
            },
          ],
        },
      },
    })) as any,
  })

  const res = await catalog.resourceAction('musicSearch', {
    extensionId: CATALOG_EXTENSION_ID,
    source: 'kg',
    name: '稻香',
    page: 1,
    limit: 10,
  })
  assert.equal(res.list.length, 1)
  assert.equal(res.list[0].meta.picUrl, 'https://imge.kugou.com/stdmusic/400/20261229/20261229234842542718.jpg')
})

test('BuiltInCatalog falls back to c.y.qq.com client_search_cp when tx desktop search returns code 2001', async () => {
  const seenUrls: string[] = []
  const catalog = createBuiltInCatalog({
    getLocale: () => 'zh-cn',
    logcat: { info: () => {}, warn: () => {}, error: () => {} },
    requestFn: (async (url: string) => {
      seenUrls.push(url)
      if (url.includes('u.y.qq.com/cgi-bin/musics.fcg')) {
        return {
          statusCode: 200,
          headers: {},
          body: {
            code: 0,
            req: {
              code: 2001,
              data: { body: { song: { list: [] } }, meta: { sum: 0 } },
            },
          },
        }
      }
      if (url.includes('c.y.qq.com/soso/fcgi-bin/client_search_cp')) {
        return {
          statusCode: 200,
          headers: {},
          body: {
            code: 0,
            data: {
              song: {
                totalnum: 156,
                list: [
                  {
                    id: 755429827,
                    mid: '004ceag51jj8Eb',
                    title: '白日梦醒',
                    interval: 193,
                    singer: [{ id: 4284, mid: '004DFS271osAwp', name: '陈小春' }],
                    album: { id: 110046347, mid: '001pXvy74Z5Ka2', name: '白日梦醒' },
                    file: {
                      media_mid: '003xkpNz1Voy77',
                      size_128mp3: 3096439,
                      size_320mp3: 7740802,
                      size_flac: 43907377,
                      size_hires: 0,
                    },
                  },
                ],
              },
            },
          },
        }
      }
      throw new Error(`Unexpected URL: ${url}`)
    }) as any,
  })

  const res = await catalog.resourceAction('musicSearch', {
    extensionId: CATALOG_EXTENSION_ID,
    source: 'tx',
    name: '白日梦醒',
    page: 1,
    limit: 25,
  })
  assert.equal(res.total, 156)
  assert.equal(res.list.length, 1)
  assert.equal(res.list[0].id, 'tx_004ceag51jj8Eb')
  assert.equal(res.list[0].name, '白日梦醒')
  assert.equal(res.list[0].singer, '陈小春')
  assert.equal(res.list[0].meta.picUrl, 'https://y.gtimg.cn/music/photo_new/T002R500x500M000001pXvy74Z5Ka2.jpg')
  assert.ok(res.list[0].meta.qualitys?.flac)
  assert.ok(seenUrls.some((u) => u.includes('c.y.qq.com/soso/fcgi-bin/client_search_cp')))

  // Subsequent search within the 10m cooldown should go directly to c.y.qq.com without wasting an RTT on u.y.qq.com
  seenUrls.length = 0
  const res2 = await catalog.resourceAction('musicSearch', {
    extensionId: CATALOG_EXTENSION_ID,
    source: 'tx',
    name: '白日梦醒',
    page: 2,
    limit: 25,
  })
  assert.equal(res2.list.length, 1)
  assert.equal(seenUrls.length, 1)
  assert.ok(seenUrls[0].includes('c.y.qq.com/soso/fcgi-bin/client_search_cp'))
})

test('BuiltInCatalog degrades gracefully when kg recommend songlist fails or hotTag is malformed', async () => {
  const catalog = createBuiltInCatalog({
    getLocale: () => 'zh-cn',
    logcat: { info: () => {}, warn: () => {}, error: () => {} },
    requestFn: (async (url: string) => {
      if (url.includes('everydayrec.service.kugou.com/guess_special_recommend')) {
        throw new Error('recommend endpoint timeout')
      }
      if (url.includes('getSpecial?is_ajax=1')) {
        return {
          statusCode: 200,
          headers: {},
          body: {
            status: 1,
            special_db: [
              {
                specialid: 12345,
                nickname: '酷狗编辑',
                specialname: '华语精选',
                publishtime: '2026-01-01',
                imgurl: 'http://imge.kugou.com/soft/collection/400/20260101/test.jpg',
                intro: '精选歌单',
                play_count: 10000,
              },
            ],
          },
        }
      }
      if (url.includes('getSpecial?is_smarty=1')) {
        return {
          statusCode: 200,
          headers: {},
          body: {
            status: 1,
            data: {
              params: { total: 100, pagesize: 30 },
              hotTag: null,
              tagids: {
                主题: {
                  data: [{ id: 12, name: '经典' }],
                },
              },
            },
          },
        }
      }
      throw new Error(`Unexpected URL: ${url}`)
    }) as any,
  })

  const songlists = await catalog.resourceAction('songlist', {
    extensionId: CATALOG_EXTENSION_ID,
    source: 'kg',
    sort: '5',
    tag: '',
    page: 1,
    limit: 24,
  })
  assert.equal(songlists.list.length, 1)
  assert.equal(songlists.list[0].id, 'id_12345')

  const tags = await catalog.resourceAction('songlistTags', {
    extensionId: CATALOG_EXTENSION_ID,
    source: 'kg',
  })
  assert.equal(tags.hotTags.length, 0)
  assert.equal(tags.tags.length, 1)
  assert.equal(tags.tags[0].name, '主题')
  assert.equal(tags.tags[0].list[0].id, '12')
})

test('BuiltInCatalog degrades gracefully when one of songlistTags endpoints fails on kw, tx, or wy', async () => {
  const makeCatalog = (handler: (url: string) => Promise<any>) =>
    createBuiltInCatalog({
      getLocale: () => 'zh-cn',
      logcat: { info: () => {}, warn: () => {}, error: () => {} },
      requestFn: handler as any,
    })

  // 1) kw: getHotTag fails, getTag succeeds -> keep category tags
  const kwCatalog = makeCatalog(async (url) => {
    if (url.includes('getRcmTagList')) throw new Error('kw hotTag timeout')
    if (url.includes('getTagList')) {
      return {
        statusCode: 200,
        headers: {},
        body: {
          code: 200,
          data: [{ name: '语种', data: [{ id: 1, digest: 43, name: '华语' }] }],
        },
      }
    }
    throw new Error(`Unexpected kw URL: ${url}`)
  })
  const kwTags = await kwCatalog.resourceAction('songlistTags', {
    extensionId: CATALOG_EXTENSION_ID,
    source: 'kw',
  })
  assert.equal(kwTags.tags.length, 1)
  assert.equal(kwTags.tags[0].list[0].id, '1-43')
  assert.equal(kwTags.hotTags.length, 0)

  // 2) tx: category_playlist.html hotTag fails, u.y.qq.com categories succeed -> keep category tags
  const txCatalog = makeCatalog(async (url) => {
    if (url.includes('category_playlist.html')) {
      return { statusCode: 503, headers: {}, body: 'service unavailable' }
    }
    if (url.includes('u.y.qq.com/cgi-bin/musicu.fcg')) {
      return {
        statusCode: 200,
        headers: {},
        body: {
          tags: {
            data: {
              v_group: [{ group_name: '语种', v_item: [{ id: 165, name: '国语' }] }],
            },
          },
        },
      }
    }
    throw new Error(`Unexpected tx URL: ${url}`)
  })
  const txTags = await txCatalog.resourceAction('songlistTags', {
    extensionId: CATALOG_EXTENSION_ID,
    source: 'tx',
  })
  assert.equal(txTags.tags.length, 1)
  assert.equal(txTags.tags[0].list[0].id, '165')
  assert.equal(txTags.hotTags.length, 0)

  // 3) wy: playlist/catalogue fails, playlist/hottags succeeds -> keep hotTags
  const wyCatalog = makeCatalog(async (url) => {
    if (url.includes('/weapi/playlist/catalogue')) throw new Error('wy catalogue rate-limited')
    if (url.includes('/weapi/playlist/hottags')) {
      return {
        statusCode: 200,
        headers: {},
        body: {
          code: 200,
          tags: [{ playlistTag: { name: '华语' } }],
        },
      }
    }
    throw new Error(`Unexpected wy URL: ${url}`)
  })
  const wyTags = await wyCatalog.resourceAction('songlistTags', {
    extensionId: CATALOG_EXTENSION_ID,
    source: 'wy',
  })
  assert.equal(wyTags.tags.length, 0)
  assert.equal(wyTags.hotTags.length, 1)
  assert.equal(wyTags.hotTags[0].name, '华语')

  // 4) Both endpoints fail -> still rejects so callers can retry or fall back to snapshot
  const kwAllFail = makeCatalog(async () => {
    throw new Error('network down')
  })
  await assert.rejects(
    () =>
      kwAllFail.resourceAction('songlistTags', {
        extensionId: CATALOG_EXTENSION_ID,
        source: 'kw',
      }),
    /songlistTags failed/i,
  )
})

test('BuiltInCatalog extracts songlistDetail track covers for kg, kw, mg, and handles tx zero albumId safely', async () => {
  const catalog = createBuiltInCatalog({
    getLocale: () => 'zh-cn',
    logcat: { info: () => {}, warn: () => {}, error: () => {} },
    requestFn: (async (url: string) => {
      // 1) kg songlistDetail: HTML page + album_audio/audio batch metadata
      if (url.includes('yueku/v9/special/single/3382855')) {
        return {
          statusCode: 200,
          headers: {},
          body: `
            <script>
              var global = {
                name: "游戏高燃",
                pic: "http://c1.kgimg.com/custom/150/cover.jpg"
              };
              global.data = [{"hash":"HASH111"},{"hash":"HASH222"}];
            </script>
          `,
        }
      }
      if (url.includes('gateway.kugou.com/v2/album_audio/audio')) {
        return {
          statusCode: 200,
          headers: {},
          body: {
            error_code: 0,
            data: [
              [
                {
                  songname: 'Glitter & Gold',
                  author_name: 'Barns Courtney',
                  album_info: {
                    album_id: '14964679',
                    album_name: 'Pressure',
                    sizable_cover: 'http://imge.kugou.com/stdmusic/{size}/20250228/cover1.jpg',
                  },
                  audio_info: {
                    audio_id: '46144692',
                    hash: 'HASH111',
                    filesize: '2943098',
                    timelength: '183902',
                    audio_group_id: '340',
                  },
                },
              ],
              [
                {
                  songname: 'HYDRA',
                  author_name: 'MYTH & ROID',
                  album_info: {
                    album_id: '8342202',
                    album_name: 'HYDRA',
                    sizable_cover: '',
                  },
                  audio_info: {
                    audio_id: '99887766',
                    hash: 'HASH222',
                    filesize: '2943098',
                    timelength: '294000',
                    audio_group_id: '341',
                  },
                },
              ],
            ],
          },
        }
      }

      // 2) kw songlistDetail (digest-8)
      if (url.includes('nplserver.kuwo.cn/pl.svc')) {
        return {
          statusCode: 200,
          headers: {},
          body: {
            result: 'ok',
            rn: 100,
            total: 2,
            title: '酷我歌单',
            pic: 'http://img1.kuwo.cn/star/userpl2015/cover.jpg',
            info: '简介',
            uname: '作者',
            playnum: 12345,
            musiclist: [
              {
                id: '404760',
                name: '日不落',
                artist: '蔡依林',
                album: 'LOVE',
                albumid: '27211',
                duration: '226',
                N_MINFO: 'level:p,bitrate:128,format:mp3,size:3.46Mb',
                albumpic: 'http://img3.kwcdn.kuwo.cn/star/albumcover/120/s4s26/76/2333532971.jpg',
                artistPic: 'http://img3.kuwo.cn/star/starheads/120/s4s67/8/3629759113.jpg',
              },
              {
                id: '404761',
                name: '纯人声曲目',
                artist: '歌手乙',
                album: '',
                albumid: '0',
                duration: '200',
                N_MINFO: 'level:p,bitrate:128,format:mp3,size:3.10Mb',
                albumpic: '',
                artistPic: 'http://img3.kuwo.cn/star/starheads/120/s4s67/8/999999.jpg',
              },
            ],
          },
        }
      }

      // 3) tx songlistDetail with albumId === "0" edge case
      if (url.includes('u.y.qq.com/cgi-bin/musicu.fcg')) {
        return {
          statusCode: 200,
          headers: {},
          body: {
            code: 0,
            req_1: {
              code: 0,
              data: {
                dirinfo: {
                  title: 'QQ歌单',
                  picurl: 'https://qpic.y.qq.com/cover.jpg',
                  desc: '',
                  host_nick: '作者',
                  listennum: 500,
                  songnum: 2,
                },
                songlist: [
                  {
                    id: 1001,
                    mid: 'txmid1',
                    title: '无专辑ID歌曲',
                    interval: 210,
                    singer: [{ id: 1, mid: '0025NhlN2yWrP4', name: '周杰伦' }],
                    album: { id: 0, mid: '0', name: '' },
                    file: { media_mid: 'm1', size_128mp3: 3000000, size_320mp3: 0, size_flac: 0, size_hires: 0 },
                  },
                  {
                    id: 1002,
                    mid: 'txmid2',
                    title: '无专辑无歌手ID',
                    interval: 180,
                    singer: [{ id: 2, mid: '', name: '未知' }],
                    album: { id: 0, mid: '', name: '' },
                    file: { media_mid: 'm2', size_128mp3: 3000000, size_320mp3: 0, size_flac: 0, size_hires: 0 },
                  },
                ],
              },
            },
          },
        }
      }

      // 4) mg topSongsDetail with relative albumImgs path
      if (url.includes('querycontentbyId.do')) {
        return {
          statusCode: 200,
          headers: {},
          body: {
            code: '000000',
            columnInfo: {
              columnTitle: '咪咕热歌榜',
              columnSmallpicUrl: 'https://d.musicapp.migu.cn/board.jpg',
              columnDes: '',
              columnUpdateTime: '2026-01-01',
              contentsCount: 1,
              contents: [
                {
                  objectInfo: {
                    songId: 'mg001',
                    songName: '富士山下',
                    artists: [{ name: '陈奕迅' }],
                    album: 'What Going On',
                    albumId: 'alb1',
                    length: '04:19',
                    copyrightId: 'cp1',
                    contentId: 'ct1',
                    albumImgs: [{ img: '/data/oss/resource/00/2h/vf/q3.webp' }],
                    newRateFormats: [{ formatType: 'PQ', size: '3500000' }],
                  },
                },
              ],
            },
          },
        }
      }

      throw new Error(`Unexpected URL: ${url}`)
    }) as any,
  })

  // Assert kg songlistDetail extracts album_info.sizable_cover
  const kgDetail = await catalog.resourceAction('songlistDetail', {
    extensionId: CATALOG_EXTENSION_ID,
    source: 'kg',
    id: 'id_3382855',
    page: 1,
    limit: 50,
  })
  assert.equal(kgDetail.list.length, 2)
  assert.equal(
    kgDetail.list[0].meta.picUrl,
    'https://imge.kugou.com/stdmusic/400/20250228/cover1.jpg',
  )
  assert.equal(kgDetail.list[1].meta.picUrl, null)

  // Assert kw songlistDetail extracts albumpic -> artistPic with https & 300 upgrade
  const kwDetail = await catalog.resourceAction('songlistDetail', {
    extensionId: CATALOG_EXTENSION_ID,
    source: 'kw',
    id: 'digest-8__12345',
    page: 1,
    limit: 50,
  })
  assert.equal(kwDetail.list.length, 2)
  assert.equal(
    kwDetail.list[0].meta.picUrl,
    'https://img3.kuwo.cn/star/albumcover/300/s4s26/76/2333532971.jpg',
  )
  assert.equal(
    kwDetail.list[1].meta.picUrl,
    'https://img3.kuwo.cn/star/starheads/300/s4s67/8/999999.jpg',
  )

  // Assert tx songlistDetail treats albumId="0" as missing album and avoids empty T001R500x500M000.jpg
  const txDetail = await catalog.resourceAction('songlistDetail', {
    extensionId: CATALOG_EXTENSION_ID,
    source: 'tx',
    id: '123456',
    page: 1,
    limit: 50,
  })
  assert.equal(txDetail.list.length, 2)
  assert.equal(
    txDetail.list[0].meta.picUrl,
    'https://y.gtimg.cn/music/photo_new/T001R500x500M0000025NhlN2yWrP4.jpg',
  )
  assert.equal(txDetail.list[1].meta.picUrl, '')

  // Assert mg buildMusicInfoList normalizes relative albumImgs path
  const mgTop = await catalog.resourceAction('topSongsDetail', {
    extensionId: CATALOG_EXTENSION_ID,
    source: 'mg',
    id: '27553319',
    date: '',
    page: 1,
    limit: 10,
  })
  assert.equal(mgTop.list.length, 1)
  assert.equal(
    mgTop.list[0].meta.picUrl,
    'http://d.musicapp.migu.cn/data/oss/resource/00/2h/vf/q3.webp',
  )
})
