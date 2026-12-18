'use strict';
const { SlashCommandBuilder } = require('discord.js');
const { updateServerSettings } = require('../utils/database.js');

const TIME_CHOICES=[
 {name:'30 ثانيه',value:'30'},{name:'1 دقيقة',value:'60'},{name:'2 دقيقة',value:'120'},
 {name:'3 دقائق',value:'180'},{name:'4 دقائق',value:'240'},{name:'5 دقائق',value:'300'}
];

const command=new SlashCommandBuilder()
 .setName('setup-roulette')
 .setDescription('إعداد الروليت')
 .setDMPermission(true)
 .addStringOption(o=>o.setName('time').setDescription('وقت التسجيل').setRequired(false).addChoices(...TIME_CHOICES))
 .addIntegerOption(o=>o.setName('players').setDescription('عدد اللاعبين').setRequired(false).setMinValue(2).setMaxValue(100));

async function execute(interaction){
 if(!interaction.guildId) return interaction.reply({content:'❌ استخدم الأمر داخل السيرفر.',ephemeral:true});
 if(!interaction.memberPermissions?.has('Administrator')) return interaction.reply({content:'❌ هذا الأمر للإداريين فقط.',ephemeral:true});
 const time=interaction.options.getString('time');
 const players=interaction.options.getInteger('players');
 const guild = interaction.client.guilds.cache.first();
 if(!guild) return interaction.reply({content:'❌ البوت غير موجود في السيرفر.',ephemeral:true});
 const member=await guild.members.fetch(interaction.user.id).catch(()=>null);
 if(!member) return interaction.reply({content:'❌ لا تملك صلاحية استخدام الإعدادات لهذا السيرفر.',ephemeral:true});
 const updates={};
 if(time) updates.startTime=Number(time);
 if(players) updates.maxPlayers=players;
 updateServerSettings(guild.id,updates);
 return interaction.reply({content:'✅ تم حفظ إعدادات الروليت بنجاح.',ephemeral:true});
}
module.exports={data:command,execute};
