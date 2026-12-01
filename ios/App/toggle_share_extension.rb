# ShareExtension ターゲットの一時的な除外/復元（Plan 0012 Phase B）。
# App Group / 拡張 Bundle ID のポータル登録が済むまで、TestFlight アーカイブ時は
# off にして App 単体構成に戻す（配布レーンは拡張署名に未対応のため）。
# 使い方: cd ios/App && bundle exec ruby toggle_share_extension.rb off|on
require 'xcodeproj'

mode = ARGV[0]
abort '使い方: toggle_share_extension.rb off|on' unless %w[off on].include?(mode)

ENTITLEMENTS = 'App/App.entitlements'
GROUP_KEY = 'com.apple.security.application-groups'

if mode == 'off'
  project = Xcodeproj::Project.open('App.xcodeproj')
  ext = project.targets.find { |t| t.name == 'ShareExtension' }
  if ext
    app = project.targets.find { |t| t.name == 'App' }
    app.dependencies.select { |d| d.target&.uuid == ext.uuid }.each(&:remove_from_project)
    app.copy_files_build_phases.select { |p| p.name == 'Embed Foundation Extensions' }.each do |phase|
      phase.files.to_a.each(&:remove_from_project)
      phase.remove_from_project
    end
    ext.remove_from_project
    project.save
    puts 'ShareExtension ターゲットを除外しました'
  else
    puts 'ShareExtension ターゲットは既にありません'
  end
  # App Group の entitlement も外す（プロファイルに含まれないため）
  plist = File.read(ENTITLEMENTS)
  stripped = plist.sub(/\t<key>#{Regexp.escape(GROUP_KEY)}<\/key>\n\t<array>.*?<\/array>\n/m, '')
  File.write(ENTITLEMENTS, stripped)
  puts 'App.entitlements から App Group を外しました' if stripped != plist
else
  # 復元: entitlement を戻してから追加スクリプトを再実行（冪等）
  plist = File.read(ENTITLEMENTS)
  unless plist.include?(GROUP_KEY)
    plist = plist.sub("</dict>\n</plist>", <<~XML)
      \t<key>#{GROUP_KEY}</key>
      \t<array>
      \t\t<string>group.space.riinswork.missririca</string>
      \t</array>
      </dict>
      </plist>
    XML
    File.write(ENTITLEMENTS, plist)
    puts 'App.entitlements に App Group を戻しました'
  end
  system('bundle', 'exec', 'ruby', 'add_share_extension.rb') or abort '追加スクリプトが失敗しました'
  # PRODUCT_NAME は add スクリプトが設定しないため補う（既知の罠）
  project = Xcodeproj::Project.open('App.xcodeproj')
  ext = project.targets.find { |t| t.name == 'ShareExtension' }
  ext.build_configurations.each { |c| c.build_settings['PRODUCT_NAME'] = '$(TARGET_NAME)' }
  project.save
  puts 'ShareExtension を復元しました'
end
