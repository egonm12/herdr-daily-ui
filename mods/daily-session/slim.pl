#!/usr/bin/perl
# Prints a pi transcript with only what the Session panel reads, so long
# sessions (often several MB of tool output) stay small: tool results lose
# their content, tool calls keep path, command and title, texts are capped.
use strict;
use warnings;
# JSON::XS ships with macOS and is ~30x faster; JSON::PP is the fallback.
my $json = eval { require JSON::XS; JSON::XS->new->utf8->canonical }
  // do { require JSON::PP; JSON::PP->new->utf8->canonical };
my $cap = sub { my ($s, $n) = @_; return defined $s && length($s) > $n ? substr($s, 0, $n) : $s; };

# Keep only resource identity, never request bodies, in tool arguments.
my $link_args = sub {
  my ($args) = @_;
  return {} unless ref $args eq 'HASH';
  my %kept;
  for my $key (qw(path file_path filePath title document_id documentId form_id formId spreadsheet_id spreadsheetId presentation_id presentationId file_id fileId url)) {
    $kept{$key} = $cap->($args->{$key}, 4096) if defined $args->{$key} && !ref $args->{$key};
  }
  return \%kept;
};

# Optional second argument: a byte offset to start from, so the panel only
# reads what was appended. Stops before an unfinished last line and ends
# with {"type":"__offset","offset":N}: where the next read starts.
open(my $in, '<', $ARGV[0]) or die "cannot read $ARGV[0]\n";
binmode $in;
my $offset = $ARGV[1] // 0;
$offset = 0 if $offset > -s $in;
my $start = $offset + 0;
seek($in, $offset, 0);
while (my $line = <$in>) {
  last unless $line =~ /\n\z/;
  $offset += length $line;
  my $e = eval { $json->decode($line) } or next;
  if (($e->{type} // '') eq 'message' && ref $e->{message} eq 'HASH') {
    my $m = $e->{message};
    if (($m->{role} // '') !~ /^(user|assistant|toolResult)$/) {
      $e->{message} = { role => $m->{role} };
      print $json->encode($e), "\n";
      next;
    }
    if (($m->{role} // '') eq 'toolResult') {
      my $text = '';
      if (ref $m->{content} eq 'ARRAY') {
        $text = join "\n", map { $_->{text} // '' } grep { ($_->{type} // '') eq 'text' } @{ $m->{content} };
      }
      my $name = $m->{toolName} // '';
      my $link_result = $name eq 'codemode' || $name =~ /^mcp__google_workspace__.*(?:doc|form|sheet|presentation|slide)/;
      $m->{content} = [{ type => 'text', text => $cap->($text, $link_result ? 8000 : 300) }];
      if (ref $m->{nestedCalls} eq 'HASH' && ref $m->{nestedCalls}{calls} eq 'ARRAY') {
        $m->{nestedCalls}{calls} = [map {
          { id => $_->{id}, name => $_->{name}, status => $_->{status}, arguments => $link_args->($_->{arguments}) }
        } grep { ref $_ eq 'HASH' && ($_->{name} // '') =~ /^(?:(?:mcp__google_workspace__.*(?:doc|form|sheet|presentation|slide))|edit|write|read)$/ } @{ $m->{nestedCalls}{calls} }];
      }
    } elsif (ref $m->{content} eq 'ARRAY') {
      my @kept;
      for my $b (@{ $m->{content} }) {
        my $t = $b->{type} // '';
        if ($t eq 'text') { push @kept, { type => 'text', text => $cap->($b->{text}, 4000) }; }
        elsif ($t eq 'toolCall') {
          my $a = $b->{arguments} // {};
          my $args = $link_args->($a);
          $args->{command} = $cap->($a->{command}, 4000) if defined $a->{command};
          push @kept, { type => 'toolCall', id => $b->{id}, name => $b->{name}, arguments => $args };
        }
      }
      $m->{content} = \@kept;
    } elsif (defined $m->{content} && !ref $m->{content}) {
      $m->{content} = $cap->($m->{content}, 4000);
    }
  } elsif (($e->{type} // '') eq 'compaction') {
    $e->{summary} = $cap->($e->{summary}, 2000);
  } elsif (($e->{type} // '') ne 'session' && ($e->{type} // '') ne 'session_info') {
    # Other entries only matter as links in the parentId chain.
    $e = { type => $e->{type}, id => $e->{id}, parentId => $e->{parentId}, timestamp => $e->{timestamp} };
  }
  print $json->encode($e), "\n";
}
print $json->encode({ type => '__offset', start => $start, offset => $offset + 0 }), "\n";
