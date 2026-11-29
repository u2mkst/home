"use strict";
// 담당 선생님 목록(서버가 인정하는 값). 선생님이 바뀌면 여기와 아래 화면의 선택지를 같이 고친다:
//   login.html(가입 화면) · index.html(학생 프로필) · admin.html(선생님 페이지 로그인 목록의 TEACHER_NAMES)
// 이미 저장된 학생·메시지의 담당 선생님 이름은 마스터 화면 "선생님 바꾸기"로 옮긴다(api/admin.js teacher-rename).
const TEACHERS = ["김동진", "이주희", "차현준", "권준수", "박다희", "김광수", "김영호", "정지원"];

module.exports = { TEACHERS };
