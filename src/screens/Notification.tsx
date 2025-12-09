import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';

import '../config/env.dart';    // Env.BASE_URL
import '../utils/colors.dart';  // AppColors

class NotificationScreen extends StatefulWidget {
  const NotificationScreen({super.key});

  @override
  State<NotificationScreen> createState() => _NotificationScreenState();
}

class _NotificationScreenState extends State<NotificationScreen> {
  final String _baseUrl = Env.BASE_URL;

  // 'group' | 'individual'
  String _tab = 'group';

  bool _loading = true;
  List<Map<String, dynamic>> _groupNotices = [];
  List<Map<String, dynamic>> _personalNotices = [];
  int? _expandedId; // 개인 알림 펼침 상태

  @override
  void initState() {
    super.initState();
    _loadAll();
  }

  /* ---------------------- Auth + HTTP ---------------------- */

  Future<http.Response> _doFetch(
    String url, {
    String method = 'GET',
    Map<String, String>? headers,
    Object? body,
  }) async {
    final uri = Uri.parse(url);
    switch (method) {
      case 'PATCH':
        return http.patch(uri, headers: headers, body: body);
      case 'POST':
        return http.post(uri, headers: headers, body: body);
      default:
        return http.get(uri, headers: headers);
    }
  }

  Future<http.Response> _authFetch(
    String url, {
    String method = 'GET',
    Map<String, String>? headers,
    Object? body,
  }) async {
    final prefs = await SharedPreferences.getInstance();
    final access = prefs.getString('accessToken');

    Map<String, String> baseHeaders = {
      'Content-Type': 'application/json',
      if (headers != null) ...headers,
      if (access != null) 'Authorization': 'Bearer $access',
    };

    http.Response res =
        await _doFetch(url, method: method, headers: baseHeaders, body: body);

    if (res.statusCode == 401) {
      final refresh = prefs.getString('refreshToken');
      if (refresh != null) {
        final refreshRes = await http.post(
          // RN: /auth/jwt/refresh/ 인데, 지금 Flutter 전체가 /token/refresh/ 쓰고 있으면 여길 맞춰야 함
          Uri.parse('$_baseUrl/token/refresh/'),
          headers: {'Content-Type': 'application/json'},
          body: jsonEncode({'refresh': refresh}),
        );
        if (refreshRes.statusCode == 200) {
          final json = jsonDecode(refreshRes.body) as Map<String, dynamic>;
          final newAccess = json['access'] as String?;
          if (newAccess != null) {
            await prefs.setString('accessToken', newAccess);
            baseHeaders = {
              'Content-Type': 'application/json',
              if (headers != null) ...headers,
              'Authorization': 'Bearer $newAccess',
            };
            res = await _doFetch(
              url,
              method: method,
              headers: baseHeaders,
              body: body,
            );
          }
        }
      }
    }

    return res;
  }

  /* ---------------------- TS helper 포팅 ---------------------- */

  // normalizeNL
  String _normalizeNL(dynamic s) {
    final text = (s ?? '').toString();
    return text
        .replaceAll(r'\n', '\n') // literal "\n" → 줄바꿈
        .replaceAll('\r\n', '\n');
  }

  // labelStatus
  String _labelStatus(String? sc) {
    if (sc == null || sc.isEmpty) return '-';
    const map = <String, String>{
      'checking->on_hold': '접수 완료 → 보류',
      'checking->completed': '접수 완료 → 답변 완료',
      'on_hold->completed': '보류 → 답변 완료',
    };
    return map[sc] ?? sc;
  }

  // 날짜 포맷 fmt
  String _fmt(dynamic dt) {
    if (dt == null) return '';
    try {
      DateTime d;
      if (dt is String) {
        d = DateTime.tryParse(dt) ?? DateTime.now();
      } else if (dt is DateTime) {
        d = dt;
      } else {
        return dt.toString();
      }
      String p(int n) => n < 10 ? '0$n' : '$n';
      return '${d.year}-${p(d.month)}-${p(d.day)} '
          '${p(d.hour)}:${p(d.minute)}:${p(d.second)}';
    } catch (_) {
      return dt.toString();
    }
  }

  // buildGroupTitle
  String _buildGroupTitle(Map<String, dynamic> g) {
    const typeMap = <String, String>{
      'maintenance': '서비스 점검 안내',
      'release': '업데이트 안내',
      'policy': '정책 변경 안내',
      'event': '이벤트 안내',
      'outage': '서비스 장애 안내',
      'recovery': '서비스 정상화 안내',
      'location_fix': '위치 정보 오류 수정 안내',
      'new_feature': '새로운 기능 추가 안내',
      'weather_alert': '기상 악화 주의 안내',
      'animal_aggression': '동물 공격성 증가 주의',
      'report_surge': '신고 급증 주의',
      'safety_alert': '주의/위험 안내',
      'wildfire_alert': '산불 주의 안내',
      'environment': '환경 보호 안내',
      'cleanup': '환경 정화 활동 안내',
      'litter': '쓰레기/무단 투기 주의',
    };

    final noticeType = g['notice_type']?.toString();
    if (noticeType != null && typeMap.containsKey(noticeType)) {
      return typeMap[noticeType]!;
    }

    final hay = '${g['title'] ?? ''} ${g['reply'] ?? ''} ${g['content'] ?? ''}'
        .toLowerCase();

    bool test(String pattern, {bool i = false}) =>
        RegExp(pattern, caseSensitive: !i).hasMatch(hay);

    // 서비스 정상화
    if (test(r'(복구|정상화|recovered|recovery|restored|resolved)')) {
      return '서비스 정상화 안내';
    }

    // 서비스 장애
    if (test(
        r'(장애|오류|접속\s*불가|에러|error|5\d{2}|outage|downtime|service\s*unavailable)')) {
      return '서비스 장애 안내';
    }

    // weatherHit / cautionHit / softWeatherCaution
    final weatherHit = test(
      r'(태풍|호우|폭우|강풍|폭설|대설|적설|한파|폭염|미세먼지|초미세먼지|황사|우천|우박|비바람|기상\s*특보|bad\s*weather|storm|typhoon|hail|hailstorm|heavy\s*(rain|snow)|snow\s*accumulation|strong\s*wind|heat\s*wave|cold\s*wave|fine\s*dust)',
      i: true,
    );
    final cautionHit = test(
      r'(주의|주의보|경보|특보|경계|위험|유의|조심|advisory|watch|warning|alert|caution|danger|notice|발효|발령)',
      i: true,
    );
    final softWeatherCaution = test(r'(으로\s*인한|예상|가능|우려|발생)') ||
        RegExp(
          r'(우박|적설|강풍|폭설|한파)[^\n]{0,6}시(?:\s|,|:|\.|…|·|-|$)',
        ).hasMatch(hay);

    if (weatherHit && (cautionHit || softWeatherCaution)) {
      return '기상 악화 주의 안내';
    }
    if (weatherHit) {
      return '기상 관련 안내';
    }

    // aggressionHit
    final aggressionHit = test(
              r'(공격성|공격적|사납|위협적|aggressive|attack(s)?|biting|charging)',
            ) &&
        test(r'(증가|높아졌|상승|급증|spike|uptick|빈번|더\s*자주)');
    if (aggressionHit) {
      return '동물 공격성 증가 주의';
    }

    // reportSurgeHit
    final reportSurgeHit = test(r'(신고|제보|report(s)?)') &&
        test(r'(다수|급증|폭증|많음|많이|many|surge|spike|sudden\s*increase)');
    if (reportSurgeHit) {
      return '신고 급증 주의';
    }

    if (cautionHit) {
      return '주의/위험 안내';
    }

    // 위치 정보 오류 수정 안내
    if (test(r'(위치|gps|좌표|geolocation|location|정확도)') &&
        test(r'(수정|해결|고침|fix|fixed|patch|정정|보완|버그\s*수정|오류\s*수정)')) {
      return '위치 정보 오류 수정 안내';
    }

    // 새로운 기능 추가 안내
    if (test(
        r'(신규\s*기능|새로운\s*기능|feature|기능\s*추가|added|add(ed)?\s+feature|beta\s+feature)')) {
      return '새로운 기능 추가 안내';
    }

    if (test(r'(점검|maintenance)')) return '서비스 점검 안내';
    if (test(r'(업데이트|release|버전|패치\s*노트|patch)')) return '업데이트 안내';
    if (test(r'(정책|약관|privacy|policy)')) return '정책 변경 안내';
    if (test(r'(이벤트|event|캠페인|campaign)')) return '이벤트 안내';

    // 산불 주의 안내
    final wildfireHit = test(
          r'(산불|산림\s*화재|임야\s*화재|들불|forest\s*fire|wild\s*fire|bush\s*fire)',
        ) ||
        test(
          r'(red\s*flag\s*warning|건조\s*(주의보|경보|특보)|화재\s*위험\s*(지수|경보)|불조심)',
        );
    if (wildfireHit) return '산불 주의 안내';

    // cleanup / litter / environment
    final cleanupHit =
        test(r'(정화\s*활동|클린업|clean[-\s]?up|cleanup)');
    final litterHit = test(
        r'(쓰레기|무단\s*투기|illegal\s*dumping|litter|trash|garbage|waste|폐기물|담배꽁초|플라스틱|비닐|재활용|recycl(e|ing))');
    final environmentHit = test(
        r'(환경\s*보호|환경\s*캠페인|환경\s*오염|eco|sustainability|탄소\s*(중립|감축)|탄소\s*배출)');

    if (cleanupHit) return '환경 정화 활동 안내';
    if (litterHit &&
        test(r'(주의|단속|제보|신고|경고|warning|alert)')) {
      return '쓰레기/무단 투기 주의';
    }
    if (litterHit || environmentHit) {
      return '환경 보호 안내';
    }

    final title = (g['title'] ?? '').toString().trim();
    if (title.isNotEmpty) return title;
    return '공지';
  }

  /* -------- report_id 배열 → 최신 피드백 한 줄씩 맵 (TS fetchOneFeedbackByReportIds) -------- */

  Future<Map<String, String>> _fetchOneFeedbackByReportIds(
      List<int> reportIds) async {
    final uniq = reportIds.toSet().where((v) => v > 0).toList();
    final Map<String, String> map = {};

    for (final rid in uniq) {
      try {
        final res = await _authFetch('$_baseUrl/feedbacks/?report=$rid');
        if (res.statusCode < 200 || res.statusCode >= 300) continue;

        final body = jsonDecode(res.body);
        List<dynamic> arr = [];
        if (body is List) {
          arr = body;
        } else if (body is Map && body['results'] is List) {
          arr = body['results'] as List<dynamic>;
        }

        if (arr.isEmpty) continue;

        Map<String, dynamic>? chosen;
        for (final e in arr) {
          if (e is! Map<String, dynamic>) continue;
          final cur = (e['feedback_datetime'] ?? '').toString();
          if (chosen == null) {
            chosen = e;
          } else {
            final prev =
                (chosen['feedback_datetime'] ?? '').toString();
            if (cur.compareTo(prev) > 0) {
              chosen = e;
            }
          }
        }

        if (chosen != null) {
          map['$rid'] =
              (chosen['content'] ?? '').toString().trim();
        }
      } catch (_) {}
    }

    return map;
  }

  /* ---------------------- 데이터 로드 (RN useEffect) ---------------------- */

  Future<void> _loadAll() async {
    setState(() => _loading = true);
    try {
      // ① 전체 공지 (group)
      final gRes = await http.get(
        Uri.parse('$_baseUrl/notifications/?type=group'),
        headers: {'Content-Type': 'application/json'},
      );
      List<dynamic> gJson = [];
      if (gRes.statusCode >= 200 && gRes.statusCode < 300) {
        final body = jsonDecode(gRes.body);
        if (body is List) {
          gJson = body;
        } else if (body is Map && body['results'] is List) {
          gJson = body['results'] as List<dynamic>;
        }
      }
      final groupList =
          gJson.whereType<Map<String, dynamic>>().toList();

      // ② 내 알림 (individual, scope=mine)
      final nRes = await _authFetch(
        '$_baseUrl/notifications/?type=individual&scope=mine',
      );
      List<dynamic> nJson = [];
      if (nRes.statusCode >= 200 && nRes.statusCode < 300) {
        final body = jsonDecode(nRes.body);
        if (body is List) {
          nJson = body;
        } else if (body is Map && body['results'] is List) {
          nJson = body['results'] as List<dynamic>;
        }
      }
      final raw = nJson.whereType<Map<String, dynamic>>().toList();

      final rids = raw
          .map((x) {
            final v = x['report_id'] ?? x['report'];
            return int.tryParse('$v') ?? 0;
          })
          .where((v) => v > 0)
          .toList();

      final fbMap = await _fetchOneFeedbackByReportIds(rids);

      final personal = raw.map((it) {
        final username = (it['user_name'] ??
                (it['user'] is Map
                    ? (it['user']['first_name'] ??
                        it['user']['username'])
                    : null) ??
                (it['user_id'] != null
                    ? '사용자 #${it['user_id']}'
                    : '사용자'))
            .toString();

        final animal = (it['animal_name'] ??
                (it['report'] is Map &&
                        it['report']['animal'] is Map
                    ? it['report']['animal']['name_kor']
                    : null) ??
                '미상')
            .toString();

        final rid =
            int.tryParse('${it['report_id'] ?? it['report'] ?? ''}');

        final feedbackOne = rid != null ? (fbMap['$rid'] ?? '') : '';
        final replyOne = (it['reply'] ?? '').toString().trim();
        final detailText = _normalizeNL(
          replyOne.isNotEmpty ? replyOne : feedbackOne,
        );

        final id = int.tryParse('${it['id'] ?? it['notification_id'] ?? 0}') ??
            0;

        return <String, dynamic>{
          'id': id,
          'created_at': it['created_at'],
          'title': '$username - $animal',
          'animal': animal,
          'report_id': rid,
          'status_text':
              _labelStatus(it['status_change']?.toString()),
          'detailText': detailText,
        };
      }).toList();

      if (!mounted) return;
      setState(() {
        _groupNotices = groupList;
        _personalNotices = personal;
      });
    } catch (_) {
      if (!mounted) return;
      setState(() {
        _groupNotices = [];
        _personalNotices = [];
      });
    } finally {
      if (mounted) {
        setState(() => _loading = false);
      }
    }
  }

  /* ---------------------- UI ---------------------- */

  Widget _buildHeaderTabs() {
    // RN HeaderTabs 똑같이: '전체 공지' / '내 알림' + 검은 밑줄
    Widget buildTab(String key, String label) {
      final active = _tab == key;
      return GestureDetector(
        onTap: () => setState(() => _tab = key),
        behavior: HitTestBehavior.opaque,
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 8.0),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Text(
                label,
                style: TextStyle(
                  fontSize: 16,
                  fontWeight: FontWeight.w700,
                  color: active ? AppColors.black : AppColors.lightGray,
                ),
              ),
              const SizedBox(height: 6),
              Container(
                height: 2,
                width: 60,
                color: active ? AppColors.black : Colors.transparent,
              ),
            ],
          ),
        ),
      );
    }

    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        buildTab('group', '전체 공지'),
        const SizedBox(width: 24),
        buildTab('individual', '내 알림'),
      ],
    );
  }

  Widget _buildGroupList() {
    if (_groupNotices.isEmpty) {
      return _buildEmpty(_tab == 'group' ? '공지 없음' : '내 알림 없음');
    }

    return ListView.builder(
      itemCount: _groupNotices.length,
      itemBuilder: (context, index) {
        final item = _groupNotices[index];
        return Container(
          padding: const EdgeInsets.all(16),
          decoration: BoxDecoration(
            border: Border(
              bottom: BorderSide(
                color: AppColors.gray,
                width: 1,
              ),
            ),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                _buildGroupTitle(item),
                style: const TextStyle(
                  fontSize: 16,
                  fontWeight: FontWeight.bold,
                  color: AppColors.black,
                ),
              ),
              const SizedBox(height: 6),
              Text(
                _normalizeNL(
                  item['content'] ?? item['reply'] ?? '',
                ),
                style: TextStyle(
                  fontSize: 14,
                  color: AppColors.darkGray,
                  height: 1.4,
                ),
              ),
              const SizedBox(height: 6),
              Text(
                _fmt(item['created_at']),
                style: TextStyle(
                  fontSize: 12,
                  color: AppColors.lightGray,
                ),
              ),
            ],
          ),
        );
      },
    );
  }

  Widget _buildPersonalList() {
    if (_personalNotices.isEmpty) {
      return _buildEmpty('내 알림 없음');
    }

    return ListView.builder(
      itemCount: _personalNotices.length,
      itemBuilder: (context, index) {
        final item = _personalNotices[index];
        final id = item['id'] as int? ?? index;
        final isExpanded = _expandedId == id;

        return GestureDetector(
          onTap: () {
            setState(() {
              _expandedId = isExpanded ? null : id;
            });
          },
          child: Container(
            padding: const EdgeInsets.all(16),
            decoration: BoxDecoration(
              border: Border(
                bottom: BorderSide(
                  color: AppColors.gray,
                  width: 1,
                ),
              ),
            ),
            child: Column(
              crossAxisAlignment:
                  CrossAxisAlignment.start,
              children: [
                Text(
                  (item['title'] ?? '내 알림').toString(),
                  style: const TextStyle(
                    fontSize: 16,
                    fontWeight: FontWeight.bold,
                    color: AppColors.black,
                  ),
                ),
                const SizedBox(height: 4),
                Text(
                  _fmt(item['created_at']),
                  style: TextStyle(
                    fontSize: 12,
                    color: AppColors.lightGray,
                  ),
                ),
                if (isExpanded) ...[
                  const SizedBox(height: 8),
                  Text(
                    '동물: ${item['animal'] ?? '-'} · 신고 ID: ${item['report_id'] ?? '-'}',
                    style: TextStyle(
                      fontSize: 13,
                      color: AppColors.darkGray,
                    ),
                  ),
                  const SizedBox(height: 2),
                  Text(
                    '상태: ${item['status_text'] ?? '-'}',
                    style: TextStyle(
                      fontSize: 13,
                      color: AppColors.darkGray,
                    ),
                  ),
                  if ((item['detailText'] ?? '').toString().isNotEmpty)
                    Padding(
                      padding: const EdgeInsets.only(top: 6),
                      child: Text(
                        item['detailText'].toString(),
                        style: TextStyle(
                          fontSize: 13,
                          color: AppColors.black,
                          height: 1.4,
                        ),
                      ),
                    ),
                ],
              ],
            ),
          ),
        );
      },
    );
  }

  Widget _buildEmpty(String text) {
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Text(
          text,
          style: TextStyle(
            color: AppColors.darkGray,
            fontSize: 14,
          ),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final body = _loading
        ? Center(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                const CircularProgressIndicator(),
                const SizedBox(height: 8),
                Text(
                  '알림을 불러오는 중입니다...',
                  style: TextStyle(
                    color: AppColors.darkGray,
                    fontSize: 14,
                  ),
                ),
              ],
            ),
          )
        : (_tab == 'group'
            ? _buildGroupList()
            : _buildPersonalList());

    return Scaffold(
      backgroundColor: AppColors.white,
      appBar: AppBar(
        backgroundColor: AppColors.white,
        foregroundColor: AppColors.black,
        centerTitle: true,
        elevation: 0,
        title: _buildHeaderTabs(), // RN HeaderTabs 대응
      ),
      body: body,
    );
  }
}
