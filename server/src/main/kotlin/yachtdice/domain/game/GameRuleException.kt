package yachtdice.domain.game

enum class RuleError(val message: String) {
    VERSION_CONFLICT("화면이 최신 상태가 아닙니다. 게임을 다시 불러왔습니다."),
    GAME_FINISHED("게임이 끝났습니다."),
    NOT_YOUR_TURN("지금은 이 자리의 차례가 아닙니다."),
    NO_REROLLS_LEFT("이번 차례에는 더 굴릴 수 없습니다."),
    NO_DICE_SELECTED("다시 굴릴 주사위를 하나 이상 고르세요."),
    INVALID_POSITION("주사위 위치는 1번부터 5번까지입니다."),
    DUPLICATE_POSITION("같은 주사위를 두 번 고를 수 없습니다."),
    SLOT_FILLED("이미 기록한 칸입니다."),
}

/** A command the rules do not allow. The game state is unchanged when this is thrown. */
class GameRuleException(val error: RuleError) : RuntimeException(error.message)
