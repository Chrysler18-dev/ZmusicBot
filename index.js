require("dotenv").config();

const {
  Client,
  GatewayIntentBits
} = require("discord.js");

const {
  joinVoiceChannel,
  createAudioPlayer,
  createAudioResource,
  AudioPlayerStatus,
  VoiceConnectionStatus,
  entersState,
  NoSubscriberBehavior
} = require("@discordjs/voice");

const play = require("play-dl");

process.on("unhandledRejection", console.error);
process.on("uncaughtException", console.error);

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildVoiceStates
  ]
});

const queues = new Map();

client.once("ready", () => {
  console.log(`Logged in as ${client.user.tag}`);
});

client.on("messageCreate", async (message) => {
  console.log("Message detected:", message.content);
  if (message.author.bot) return;
  if (!message.content.startsWith("!")) return;

  const args = message.content.slice(1).trim().split(/ +/);
  const command = args.shift().toLowerCase();

  if (command === "play") {
    const query = args.join(" ");
    if (!query) return message.reply("Provide a song name or URL.");

    const voiceChannel = message.member.voice.channel;
    if (!voiceChannel) return message.reply("Join VC first.");

    let queue = queues.get(message.guild.id);

    if (!queue) {
      queue = createQueue(voiceChannel);
      queues.set(message.guild.id, queue);
    }

    let song;

    if (play.yt_validate(query) === "video") {
      const info = await play.video_basic_info(query);
      song = {
        title: info.video_details.title,
        url: info.video_details.url
      };
    } else {
      const results = await play.search(query, { limit: 1 });
      if (!results.length) return message.reply("No results.");

      song = {
        title: results[0].title,
        url: results[0].url
      };
    }

    queue.songs.push(song);

    message.reply(`Added: ${song.title}`);

    if (!queue.playing) {
      playSong(message.guild, queue.songs[0]);
    }
  }

  if (command === "skip") {
    const queue = queues.get(message.guild.id);
    if (!queue) return message.reply("Nothing playing.");

    queue.player.stop();
    message.reply("Skipped.");
  }

  if (command === "stop") {
    const queue = queues.get(message.guild.id);
    if (!queue) return message.reply("Nothing playing.");

    queue.songs = [];
    queue.player.stop();

    message.reply("Stopped music, staying in VC.");
  }
});

function createQueue(voiceChannel) {
  const player = createAudioPlayer({
    behaviors: {
      noSubscriber: NoSubscriberBehavior.Play
    }
  });

  const connection = joinVoiceChannel({
    channelId: voiceChannel.id,
    guildId: voiceChannel.guild.id,
    adapterCreator: voiceChannel.guild.voiceAdapterCreator,
    selfDeaf: true
  });

  const queue = {
    voiceChannel,
    connection,
    player,
    songs: [],
    playing: false
  };

  connection.subscribe(player);

  maintainConnection(queue);

  return queue;
}

function maintainConnection(queue) {
  queue.connection.on(VoiceConnectionStatus.Disconnected, async () => {
    try {
      await Promise.race([
        entersState(queue.connection, VoiceConnectionStatus.Signalling, 5000),
        entersState(queue.connection, VoiceConnectionStatus.Connecting, 5000)
      ]);
    } catch {
      queue.connection.destroy();

      queue.connection = joinVoiceChannel({
        channelId: queue.voiceChannel.id,
        guildId: queue.voiceChannel.guild.id,
        adapterCreator: queue.voiceChannel.guild.voiceAdapterCreator,
        selfDeaf: true
      });

      queue.connection.subscribe(queue.player);

      maintainConnection(queue);
    }
  });

  queue.player.on(AudioPlayerStatus.Idle, () => {
    if (!queue.songs.length) {
      playSilence(queue);
    }
  });
}

function playSilence(queue) {
  try {
    const resource = createAudioResource("silence.mp3");
    queue.player.play(resource);
  } catch {
    console.log("Missing silence.mp3");
  }
}

async function playSong(guild, song) {
  const queue = queues.get(guild.id);

  if (!song) {
    queue.playing = false;
    playSilence(queue);
    return;
  }

  queue.playing = true;

  const stream = await play.stream(song.url);

  const resource = createAudioResource(stream.stream, {
    inputType: stream.type
  });

  queue.player.play(resource);

  queue.player.once(AudioPlayerStatus.Idle, () => {
    queue.songs.shift();
    playSong(guild, queue.songs[0]);
  });

  console.log(`Now playing: ${song.title}`);
}

client.login(process.env.TOKEN);
