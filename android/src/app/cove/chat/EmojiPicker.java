package app.cove.chat;

import android.app.Dialog;
import android.graphics.Color;
import android.graphics.drawable.ColorDrawable;
import android.text.Editable;
import android.text.InputType;
import android.text.TextWatcher;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowManager;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.HorizontalScrollView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import java.util.ArrayList;
import java.util.List;

/**
 * Categorised emoji palette for reactions, opened by the "+" at the end of a
 * message menu's quick-reaction strip. Entries are "emoji:keywords" so the
 * search box can match names ("pizza", "heart") as well as the emoji itself.
 */
final class EmojiPicker {

    private static final String[][] CATEGORIES = {
            {"Smileys",
                    "😀:grin happy smile|😃:smile happy|😄:smile laugh|😁:grin beaming|"
                            + "😆:laugh squint|😅:sweat relief|😂:joy tears laugh|🤣:rofl laugh|"
                            + "🙂:smile|🙃:upside down|😉:wink|😊:blush|😇:halo angel|"
                            + "🥰:love hearts|😍:heart eyes love|🤩:star struck wow|😘:kiss|"
                            + "😋:yum tasty|😜:wink tongue|🤪:zany crazy|🤔:think|🤫:quiet shush|"
                            + "🤭:giggle|🤗:hug|🤐:zip|😐:neutral|😑:expressionless|😶:speechless|"
                            + "😏:smirk|😒:unamused|🙄:eye roll|😬:grimace|😴:sleep|😷:mask sick|"
                            + "🤒:sick fever|🤢:nausea|🤮:vomit|🥵:hot|🥶:cold|😵:dizzy|"
                            + "🤯:mind blown|🥳:party celebrate|😎:cool sunglasses|🤓:nerd|"
                            + "🧐:monocle|😕:confused|😟:worried|🙁:frown|😮:surprised|😲:astonished|"
                            + "😳:flushed|🥺:plead|😢:cry sad|😭:sob cry|😱:scream fear|"
                            + "😖:confounded|😞:disappointed|😓:sweat|😩:weary|😫:tired|"
                            + "🥱:yawn|😤:triumph|😡:rage angry|😠:angry|🤬:cursing|"
                            + "😈:devil|💀:skull dead|💩:poop|🤡:clown|👻:ghost|👽:alien|🤖:robot"},
            {"People",
                    "👋:wave hello|🤚:raised hand|🖐:hand fingers|✋:raised hand|🖖:vulcan|"
                            + "👌:ok|🤌:pinch|🤏:small|✌️:peace victory|🤞:fingers crossed luck|"
                            + "🤟:love you|🤘:rock|🤙:call me|👈:point left|👉:point right|"
                            + "👆:point up|👇:point down|☝️:point up|👍:thumbs up like yes|"
                            + "👎:thumbs down dislike|✊:fist|👊:punch|🤛:fist left|🤜:fist right|"
                            + "👏:clap applause|🙌:raise hands hooray|👐:open hands|🤲:palms|"
                            + "🤝:handshake deal|🙏:pray thanks please|💪:muscle strong|"
                            + "🦾:mechanical arm|🦵:leg|🦶:foot|👂:ear|👃:nose|🧠:brain|"
                            + "🫀:heart organ|🦷:tooth|👀:eyes|👁:eye|👅:tongue|👄:lips|"
                            + "💋:kiss mark|🫶:heart hands love"},
            {"Animals",
                    "🐶:dog|🐱:cat|🐭:mouse|🐹:hamster|🐰:rabbit bunny|🦊:fox|🐻:bear|"
                            + "🐼:panda|🐨:koala|🐯:tiger|🦁:lion|🐮:cow|🐷:pig|🐸:frog|"
                            + "🐵:monkey|🙈:see no evil|🙉:hear no evil|🙊:speak no evil|"
                            + "🐔:chicken|🐧:penguin|🐦:bird|🐤:chick|🦆:duck|🦅:eagle|🦉:owl|"
                            + "🦇:bat|🐺:wolf|🐗:boar|🐴:horse|🦄:unicorn|🐝:bee|🦋:butterfly|"
                            + "🐌:snail|🐞:ladybug|🐜:ant|🕷:spider|🦂:scorpion|🐢:turtle|"
                            + "🐍:snake|🦎:lizard|🦖:dinosaur|🐙:octopus|🦑:squid|🦐:shrimp|"
                            + "🦀:crab|🐡:blowfish|🐠:fish|🐬:dolphin|🐳:whale|🦈:shark|"
                            + "🐊:crocodile|🐘:elephant|🦒:giraffe|🐪:camel|🐑:sheep|🦌:deer|"
                            + "🦃:turkey|🦚:peacock|🦜:parrot|🕊:dove peace|🐇:rabbit|🦔:hedgehog"},
            {"Food",
                    "🍏:apple green|🍎:apple red|🍐:pear|🍊:orange|🍋:lemon|🍌:banana|"
                            + "🍉:watermelon|🍇:grapes|🍓:strawberry|🫐:blueberries|🍒:cherries|"
                            + "🍑:peach|🥭:mango|🍍:pineapple|🥥:coconut|🥝:kiwi|🍅:tomato|"
                            + "🍆:eggplant|🥑:avocado|🥦:broccoli|🥒:cucumber|🌶:pepper spicy|"
                            + "🌽:corn|🥕:carrot|🧄:garlic|🧅:onion|🥔:potato|🍠:sweet potato|"
                            + "🥐:croissant|🥯:bagel|🍞:bread|🥖:baguette|🥨:pretzel|🧀:cheese|"
                            + "🥚:egg|🍳:cooking|🥞:pancakes|🧇:waffle|🥓:bacon|🥩:steak meat|"
                            + "🍗:chicken leg|🍔:burger|🍟:fries|🍕:pizza|🌭:hotdog|🥪:sandwich|"
                            + "🥙:falafel wrap|🌮:taco|🌯:burrito|🥗:salad|🥘:paella|🍝:pasta|"
                            + "🍜:noodles ramen|🍲:stew|🍛:curry|🍣:sushi|🍱:bento|🥟:dumpling|"
                            + "🍤:fried shrimp|🍙:rice ball|🍚:rice|🍥:fish cake|🥮:mooncake|"
                            + "🍢:skewer|🍡:dango|🍧:shaved ice|🍨:ice cream|🍦:soft serve|"
                            + "🥧:pie|🧁:cupcake|🍰:cake|🎂:birthday cake|🍮:custard|"
                            + "🍭:lollipop|🍬:candy|🍫:chocolate|🍿:popcorn|🍩:donut|🍪:cookie|"
                            + "🥜:peanuts|🍯:honey|🥛:milk|☕:coffee|🍵:tea|🧃:juice|🥤:soda|"
                            + "🧋:bubble tea|🍺:beer|🍻:beers cheers|🥂:champagne cheers|"
                            + "🍷:wine|🥃:whiskey|🍸:cocktail|🍹:tropical drink|🍾:champagne bottle"},
            {"Activities",
                    "⚽:soccer football|🏀:basketball|🏈:football|⚾:baseball|🥎:softball|"
                            + "🎾:tennis|🏐:volleyball|🏉:rugby|🥏:frisbee|🎱:pool billiards|"
                            + "🏓:ping pong|🏸:badminton|🏒:hockey|🏑:field hockey|🥍:lacrosse|"
                            + "🏏:cricket|🥅:goal net|⛳:golf|🎣:fishing|🤿:diving|🥊:boxing|"
                            + "🥋:karate|🎽:running shirt|🛹:skateboard|🛼:roller skate|🛷:sled|"
                            + "⛸:ice skate|🥌:curling|🎿:ski|🏂:snowboard|🏋️:weight lift|"
                            + "🤼:wrestling|🤸:cartwheel|⛹️:basketball player|🤺:fencing|"
                            + "🤾:handball|🏌️:golf player|🏇:horse racing|🧘:yoga|🏄:surf|"
                            + "🏊:swim|🤽:water polo|🚣:row|🧗:climb|🚵:mountain bike|🚴:bike|"
                            + "🏆:trophy|🥇:gold medal|🥈:silver medal|🥉:bronze medal|🏅:medal|"
                            + "🎖:military medal|🎗:ribbon|🎫:ticket|🎟:admission|🎪:circus|"
                            + "🤹:juggle|🎭:theater|🩰:ballet|🎨:art palette|🎬:clapper movie|"
                            + "🎤:microphone|🎧:headphones|🎼:music score|🎹:piano|🥁:drum|"
                            + "🎷:sax|🎺:trumpet|🎸:guitar|🎻:violin|🎲:dice|🎯:target darts|"
                            + "🎳:bowling|🎮:game controller|🎰:slot machine|🧩:puzzle"},
            {"Travel",
                    "🚗:car|🚕:taxi|🚙:suv|🚌:bus|🚎:trolley|🏎:race car|🚓:police|"
                            + "🚑:ambulance|🚒:fire truck|🚐:van|🛻:pickup|🚚:truck|🚛:lorry|"
                            + "🚜:tractor|🛴:scooter|🚲:bicycle|🛵:motor scooter|🏍:motorcycle|"
                            + "🚨:siren|🚔:police car|🚘:car|🚖:taxi|🚡:cable car|🚠:cableway|"
                            + "🚟:suspension rail|🚃:railway car|🚋:tram|🚄:train|🚅:bullet train|"
                            + "🚈:light rail|🚂:steam train|🚆:train|🚇:metro|🚊:tram|🚉:station|"
                            + "✈️:airplane flight|🛫:takeoff|🛬:landing|🛩:small plane|💺:seat|"
                            + "🛰:satellite|🚀:rocket launch|🛸:ufo|🚁:helicopter|🛶:canoe|"
                            + "⛵:sailboat|🚤:speedboat|🛳:ship|⛴:ferry|🚢:ship|⚓:anchor|"
                            + "⛽:fuel|🚧:construction|🚦:traffic light|🚥:traffic light|"
                            + "🚏:bus stop|🗺:map|🗿:moai|🗽:statue liberty|🗼:tokyo tower|"
                            + "🏰:castle|🏯:castle|🏟:stadium|🎡:ferris wheel|🎢:roller coaster|"
                            + "🎠:carousel|⛲:fountain|⛱:beach umbrella|🏖:beach|🏝:island|"
                            + "🏜:desert|🌋:volcano|⛰:mountain|🏔:snow mountain|🗻:fuji|"
                            + "🏕:camping|⛺:tent|🏠:house|🏡:house garden|🏘:houses|🏭:factory|"
                            + "🏢:office|🏥:hospital|🏦:bank|🏨:hotel|🏪:store|🏫:school|"
                            + "🏛:classical building|⛪:church|🕌:mosque|🕍:synagogue|⛩:shrine|"
                            + "🌅:sunrise|🌄:sunrise mountains|🌠:shooting star|🎇:sparkler|"
                            + "🎆:fireworks|🌇:sunset|🌆:city dusk|🏙:city|🌃:night|🌌:milky way|"
                            + "🌉:bridge|🌁:foggy"},
            {"Objects",
                    "⌚:watch|📱:phone mobile|💻:laptop|⌨:keyboard|🖥:desktop|🖨:printer|"
                            + "🖱:mouse computer|🕹:joystick|💽:disk|💾:floppy save|💿:cd|📀:dvd|"
                            + "📷:camera|📸:camera flash|📹:video camera|🎥:movie camera|"
                            + "📞:phone receiver|☎:telephone|📟:pager|📠:fax|📺:tv|📻:radio|"
                            + "🎙:microphone studio|⏰:alarm clock|🕰:clock|⌛:hourglass|"
                            + "⏳:hourglass time|📡:satellite antenna|🔋:battery|🔌:plug|"
                            + "💡:bulb idea|🔦:flashlight|🕯:candle|🧯:extinguisher|💰:money bag|"
                            + "💳:credit card|💎:gem diamond|⚖:scale|🔧:wrench|🔨:hammer|"
                            + "🛠:tools|⛏:pick|🔩:bolt|⚙:gear settings|🧱:brick|⛓:chains|"
                            + "🧲:magnet|💣:bomb|🔪:knife|🗡:dagger|🛡:shield|🚬:cigarette|"
                            + "⚰:coffin|🏺:amphora|🔮:crystal ball|🧿:nazar|🔭:telescope|"
                            + "🔬:microscope|🩹:bandage|🩺:stethoscope|💊:pill|💉:syringe|"
                            + "🧬:dna|🦠:microbe|🧪:test tube|🌡:thermometer|🧹:broom|🧺:basket|"
                            + "🧻:toilet paper|🚽:toilet|🚿:shower|🛁:bathtub|🧼:soap|"
                            + "🪥:toothbrush|🪒:razor|🧽:sponge|🔑:key|🚪:door|🪑:chair|"
                            + "🛋:couch|🛏:bed|🧸:teddy|🖼:picture|🛒:cart|🎁:gift|🎈:balloon|"
                            + "🎏:carp streamer|🎀:ribbon|📦:box|📫:mailbox|✏️:pencil|✒️:pen|"
                            + "🖋:pen|🖊:pen|🖌:brush|📝:memo note|💼:briefcase|📁:folder|"
                            + "📂:folder open|📅:calendar|📆:calendar|📇:card index|📈:chart up|"
                            + "📉:chart down|📊:bar chart|📋:clipboard|📌:pushpin|📍:pin|"
                            + "📎:paperclip|✂️:scissors|🗑:trash|🔒:lock|🔓:unlock|🔐:lock key|"
                            + "🔖:bookmark|🏷:label"},
            {"Symbols",
                    "❤️:heart love red|🧡:orange heart|💛:yellow heart|💚:green heart|"
                            + "💙:blue heart|💜:purple heart|🖤:black heart|🤍:white heart|"
                            + "🤎:brown heart|💔:broken heart|❣️:heart exclamation|💕:two hearts|"
                            + "💞:revolving hearts|💓:beating heart|💗:growing heart|"
                            + "💖:sparkling heart|💘:cupid|💝:gift heart|💟:heart decoration|"
                            + "☮️:peace|✝️:cross|☪️:star crescent|🕉:om|☸️:dharma|✡️:star david|"
                            + "🔯:star|🕎:menorah|☯️:yin yang|🛐:worship|♈:aries|♉:taurus|"
                            + "♊:gemini|♋:cancer|♌:leo|♍:virgo|♎:libra|♏:scorpio|♐:sagittarius|"
                            + "♑:capricorn|♒:aquarius|♓:pisces|♨️:hot springs|🈶:charge|"
                            + "🈚:free of charge|🈸:application|🈺:open|✴️:star|🆚:versus|"
                            + "💮:flower|🉐:bargain|㊙️:secret|㊗️:congratulations|🈴:passing|"
                            + "🈵:full|🈹:discount|🈲:prohibited|🆎:ab|🆑:cl|🅾️:o|🆘:sos|"
                            + "❌:cross mark no|⭕:circle|🛑:stop|⛔:no entry|📛:name badge|"
                            + "🚫:prohibited|💯:hundred perfect|💢:anger|🚷:no pedestrians|"
                            + "🚯:no littering|🚳:no bicycles|🚱:no water|🔞:no under 18|"
                            + "📵:no phones|🚭:no smoking|❗:exclamation|❕:exclamation|"
                            + "❓:question|❔:question|‼️:double exclamation|"
                            + "⁉️:exclamation question|🔅:dim|🔆:bright|⚠️:warning|"
                            + "🚸:children crossing|🔱:trident|⚜️:fleur de lis|🔰:beginner|"
                            + "♻️:recycle|✅:check done yes|💹:chart yen|❇️:sparkle|✳️:asterisk|"
                            + "❎:negative|🌐:globe web|💠:diamond|Ⓜ️:metro|🌀:cyclone|"
                            + "💤:zzz sleep|🏧:atm|🚾:wc|♿:wheelchair|🅿️:parking|🈳:vacancy|"
                            + "🚹:men|🚺:women|🚼:baby|🚻:restroom|🚮:litter|🎦:cinema|"
                            + "📶:signal|ℹ️:info|🔤:letters|🆖:ng|🆗:ok|🆙:up|🆒:cool|"
                            + "🆕:new|🆓:free|🔟:ten|🔢:numbers|#️⃣:hash|*️⃣:asterisk|"
                            + "▶️:play|⏸:pause|⏹:stop|⏺:record|⏭:next|⏮:previous|"
                            + "⏩:fast forward|⏪:rewind|🔼:up|🔽:down|➡️:right|⬅️:left|"
                            + "⬆️:up|⬇️:down|↗️:up right|↘️:down right|↙️:down left|"
                            + "↖️:up left|↕️:up down|↔️:left right|↩️:return|↪️:forward|"
                            + "🔄:refresh|🔃:refresh|🎵:music note|🎶:notes music|➕:plus add|"
                            + "➖:minus|➗:divide|✖️:multiply|♾️:infinity|💲:dollar|"
                            + "💱:exchange|™️:trademark|©️:copyright|®️:registered|〰️:wavy|"
                            + "➰:loop|➿:double loop|🔚:end|🔙:back|🔛:on|🔝:top|🔜:soon|"
                            + "✔️:check|☑️:checkbox|🔘:radio button|🔴:red circle|"
                            + "🟠:orange circle|🟡:yellow circle|🟢:green circle|"
                            + "🔵:blue circle|🟣:purple circle|⚫:black circle|⚪:white circle|"
                            + "🟤:brown circle|🔺:up triangle|🔻:down triangle|🔸:small diamond|"
                            + "🔹:small diamond|🔶:large diamond|🔷:large diamond|"
                            + "🔳:white square|🔲:black square|🟥:red square|🟧:orange square|"
                            + "🟨:yellow square|🟩:green square|🟦:blue square|🟪:purple square|"
                            + "⬛:black square|⬜:white square|🟫:brown square|🔈:speaker|"
                            + "🔇:mute|🔉:speaker|🔊:speaker loud|🔔:bell notification|"
                            + "🔕:bell off mute|📣:megaphone|📢:loudspeaker|💬:speech bubble|"
                            + "💭:thought|🗯:angry bubble|♠️:spade|♣️:club|♥️:heart suit|"
                            + "♦️:diamond suit|🃏:joker"},
    };

    private EmojiPicker() { }

    static void show(final MainActivity a, final Menus.ReactionPick pick) {
        final Dialog dialog = new Dialog(a);
        dialog.requestWindowFeature(Window.FEATURE_NO_TITLE);

        LinearLayout card = Ui.col(a);
        card.setBackground(Ui.round(Ui.PANEL, Ui.dp(a, 18)));
        Ui.pad(card, a, 14, 14, 14, 12);

        LinearLayout head = Ui.row(a);
        LinearLayout.LayoutParams titleParams = new LinearLayout.LayoutParams(
                0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        head.addView(Ui.bold(a, "Add a reaction", 16f, Ui.TEXT), titleParams);
        TextView close = Ui.text(a, "✕", 15f, Ui.MUTED);
        close.setGravity(Gravity.CENTER);
        Ui.minTouchTarget(close, a);
        close.setPadding(Ui.dp(a, 10), Ui.dp(a, 2), Ui.dp(a, 4), Ui.dp(a, 2));
        close.setContentDescription("Close emoji picker");
        close.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) { dialog.dismiss(); }
        });
        head.addView(close);
        card.addView(head);

        final EditText search = Ui.input(a, "Search emojis");
        search.setSingleLine(true);
        search.setInputType(InputType.TYPE_CLASS_TEXT);
        LinearLayout.LayoutParams searchParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        searchParams.topMargin = Ui.dp(a, 10);
        card.addView(search, searchParams);

        HorizontalScrollView categoryScroll = new HorizontalScrollView(a);
        categoryScroll.setHorizontalScrollBarEnabled(false);
        final LinearLayout chips = Ui.row(a);
        categoryScroll.addView(chips, new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        LinearLayout.LayoutParams categoryParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        categoryParams.topMargin = Ui.dp(a, 10);
        card.addView(categoryScroll, categoryParams);

        final ScrollView gridScroll = new ScrollView(a);
        final LinearLayout grid = Ui.col(a);
        gridScroll.addView(grid);
        LinearLayout.LayoutParams gridParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, Ui.dp(a, 260));
        gridParams.topMargin = Ui.dp(a, 8);
        card.addView(gridScroll, gridParams);

        final int[] active = {0};
        final List<TextView> categoryChips = new ArrayList<TextView>();
        for (int i = 0; i < CATEGORIES.length; i += 1) {
            final int index = i;
            final TextView chip = Ui.bold(a, CATEGORIES[i][0], 12f,
                    i == 0 ? Ui.ACCENT : Ui.MUTED);
            chip.setGravity(Gravity.CENTER);
            chip.setMinimumHeight(Ui.dp(a, 44));
            chip.setPadding(Ui.dp(a, 11), Ui.dp(a, 8), Ui.dp(a, 11), Ui.dp(a, 8));
            chip.setBackground(Ui.round(i == 0 ? Ui.FIELD : Ui.PANEL, Ui.dp(a, 10)));
            chip.setClickable(true);
            chip.setFocusable(true);
            chip.setSelected(i == 0);
            chip.setContentDescription(CATEGORIES[i][0] + " emoji category");
            chip.setOnClickListener(new View.OnClickListener() {
                public void onClick(View view) {
                    active[0] = index;
                    search.setText("");
                    for (int c = 0; c < categoryChips.size(); c += 1) {
                        TextView other = categoryChips.get(c);
                        boolean on = c == index;
                        other.setTextColor(on ? Ui.ACCENT : Ui.MUTED);
                        other.setBackground(Ui.round(on ? Ui.FIELD : Ui.PANEL, Ui.dp(a, 10)));
                    }
                    render(a, grid, dialog, pick, index, "");
                }
            });
            categoryChips.add(chip);
            LinearLayout.LayoutParams chipParams = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            chipParams.rightMargin = Ui.dp(a, 4);
            chips.addView(chip, chipParams);
        }

        search.addTextChangedListener(new TextWatcher() {
            public void beforeTextChanged(CharSequence text, int start, int count, int after) { }
            public void onTextChanged(CharSequence text, int start, int before, int count) { }
            public void afterTextChanged(Editable editable) {
                render(a, grid, dialog, pick, active[0], editable.toString());
            }
        });

        render(a, grid, dialog, pick, 0, "");

        FrameLayout root = new FrameLayout(a);
        int pad = Ui.dp(a, 12);
        root.setPadding(pad, pad, pad, pad);
        root.addView(card, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        dialog.setContentView(root);
        dialog.setCanceledOnTouchOutside(true);
        dialog.setCancelable(true);

        Window window = dialog.getWindow();
        if (window != null) {
            window.setBackgroundDrawable(new ColorDrawable(Color.TRANSPARENT));
            window.addFlags(WindowManager.LayoutParams.FLAG_DIM_BEHIND);
            WindowManager.LayoutParams attrs = window.getAttributes();
            attrs.dimAmount = 0.6f;
            window.setAttributes(attrs);
            window.setLayout(ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT);
            window.setGravity(Gravity.CENTER);
        }
        dialog.show();
    }

    private static void render(MainActivity a, LinearLayout grid, final Dialog dialog,
                               final Menus.ReactionPick pick, int category, String rawQuery) {
        grid.removeAllViews();
        String query = rawQuery == null ? "" : rawQuery.trim().toLowerCase();
        List<String> entries = new ArrayList<String>();

        if (query.length() > 0) {
            for (String[] group : CATEGORIES) {
                for (String entry : group[1].split("\\|")) {
                    if (matches(entry, query)) entries.add(entry);
                }
            }
        } else {
            for (String entry : CATEGORIES[category][1].split("\\|")) {
                entries.add(entry);
            }
        }

        if (entries.isEmpty()) {
            grid.addView(Ui.text(a, "No emoji matches that search.", 13f, Ui.MUTED));
            return;
        }

        LinearLayout row = null;
        for (int i = 0; i < entries.size(); i += 1) {
            if (i % 8 == 0) {
                row = Ui.row(a);
                grid.addView(row);
            }
            String entry = entries.get(i);
            final String emoji = emojiOf(entry);
            String desc = keywordsOf(entry);
            TextView cell = Ui.text(a, emoji, 22f, Ui.TEXT);
            cell.setGravity(Gravity.CENTER);
            cell.setMinimumHeight(Ui.dp(a, 48));
            cell.setPadding(0, Ui.dp(a, 8), 0, Ui.dp(a, 8));
            cell.setClickable(true);
            cell.setFocusable(true);
            cell.setContentDescription(desc.length() > 0 ? emoji + ", " + desc : emoji);
            cell.setOnClickListener(new View.OnClickListener() {
                public void onClick(View view) {
                    if (!dialog.isShowing()) return;
                    dialog.dismiss();
                    if (pick != null) pick.onPick(emoji);
                }
            });
            row.addView(cell, new LinearLayout.LayoutParams(
                    0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        }
    }

    private static boolean matches(String entry, String query) {
        String keywords = keywordsOf(entry);
        return emojiOf(entry).equals(query) || keywords.contains(query);
    }

    private static String emojiOf(String entry) {
        int split = entry.indexOf(':');
        return split == -1 ? entry : entry.substring(0, split);
    }

    private static String keywordsOf(String entry) {
        int split = entry.indexOf(':');
        return split == -1 ? "" : entry.substring(split + 1);
    }
}
